"""Turns the downloaded people, their movements and the cars into public/diner-models.txt for blood/diner. It runs in
Blender, see make.sh.

Everything is in the game's space: metres, Y up, people and cars facing -Z. A bone is a rotation and a place. A
person bends by giving every vertex to at most two of the 21 bones in BONES. Movements are rotations of a bone in
its parent, so anyone can make them. blood/diner/models.blood reads the file, and describes it.
"""
import base64
import struct
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).parent))
from cast import CARS, CLIPS, HEIGHT, PEOPLE, WIDTH, car_box, hair_box, photo_box

BONES = ["Pelvis", "Spine", "Spine1", "Spine2", "Neck", "Head"] + [
    f"{side} {part}" for side in "LR" for part in ("Clavicle", "UpperArm", "Forearm", "Hand", "Thigh", "Calf", "Foot")
] + ["L Toe0", "R Toe0"]
PARENTS = {
    "Spine": "Pelvis", "Spine1": "Spine", "Spine2": "Spine1", "Neck": "Spine2", "Head": "Neck",
    "Clavicle": "Neck", "UpperArm": "Clavicle", "Forearm": "UpperArm", "Hand": "Forearm",
    "Thigh": "Spine", "Calf": "Thigh", "Foot": "Calf", "Toe0": "Foot",
}
FPS = 10
BODY_TRIANGLES, HEAD_TRIANGLES = 1500, 1300
CAR_SCALE = 0.7

# Blender has Z up, and there the people face -Y.
TO_GAME = Matrix(((-1, 0, 0), (0, 0, 1), (0, 1, 0)))


def parent_of(bone):
    side, _, part = bone.rpartition(" ")
    up = PARENTS.get(part)
    return up if up is None or up in BONES else f"{side} {up}"


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=str(path))
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    return rig, [o for o in bpy.data.objects if o.type == "MESH"]


def in_game(matrix):
    """The rotation and the place of a Blender matrix."""
    place, turn, _ = matrix.decompose()
    return (TO_GAME @ turn.to_matrix()).to_quaternion(), TO_GAME @ place


def pose(rig, rest=False):
    out = {}
    for b in (rig.data.bones if rest else rig.pose.bones):
        out[b.name.removeprefix("Bip01 ")] = in_game(rig.matrix_world @ (b.matrix_local if rest else b.matrix))
    return out


def in_parent(bones, name, parent):
    turn, place = bones[name]
    if parent is None:
        return turn, place
    up_turn, up_place = bones[parent]
    return up_turn.inverted() @ turn, up_turn.inverted() @ (place - up_place)


class Out:
    def __init__(self):
        self.data = bytearray()

    def add(self, kind, *values):
        self.data += struct.pack(f"<{len(values)}{kind}", *values)

    def metres(self, v):
        self.add("h", *(round(x * 8192) for x in v))

    def turn(self, q):
        self.add("h", *(round(x * 32767) for x in (q.x, q.y, q.z, q.w)))


def decimate(obj, wanted):
    now = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    mod = obj.modifiers.new("d", "DECIMATE")
    mod.ratio = min(1.0, wanted / now)
    bpy.context.view_layer.objects.active = obj
    with bpy.context.temp_override(object=obj):
        bpy.ops.object.modifier_apply(modifier="d")


def pieces(meshes):
    """Splits a person into body, head and hair, so that each can lose triangles at its own rate."""
    bpy.ops.object.select_all(action="DESELECT")
    meshes[0].select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.separate(type="MATERIAL")
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        yield o.data.materials[o.data.polygons[0].material_index].name.split("_")[1], o


def corners(obj, box, vertex):
    """`vertex(index)` gives place, normal turned with it, and bones. Returns unique corners and triangles."""
    mesh = obj.data
    mesh.calc_loop_triangles()
    uv = mesh.uv_layers[0].data
    x, y, w, h = box
    seen, verts, tris = {}, [], []
    for t in mesh.loop_triangles:
        for loop in t.loops:
            i = mesh.loops[loop].vertex_index
            u, v = uv[loop].uv
            # Half a pixel in
            u = (x + 0.5 + min(max(u, 0), 1) * (w - 1)) / WIDTH
            v = (y + 0.5 + (1 - min(max(v, 0), 1)) * (h - 1)) / HEIGHT
            key = (i, round(u * 65535), round(v * 65535))
            if key not in seen:
                seen[key] = len(verts)
                verts.append((*vertex(i, loop), key[1], key[2]))
            tris.append(seen[key])
    return verts, tris


def write_mesh(out, parts):
    verts, tris = [], []
    for v, t in parts:
        tris += [i + len(verts) for i in t]
        verts += v
    out.add("H", len(verts), len(tris) // 3)
    for place, normal, first, second, share, u, v in verts:
        out.metres(place)
        out.add("H", u, v)
        out.add("b", *(round(n * 127) for n in normal))
        out.add("B", first, second, round(share * 255))
    out.add("H", *tris)
    return len(verts), len(tris) // 3


def write_person(out, downloads, i, hands):
    name = PEOPLE[i][0]
    rig, meshes = load(downloads / f"{name}.fbx")
    bind = pose(rig, rest=True)
    # Fingers hang a little bent, as they do in the idle movement. After this they belong to the hand.
    curled = dict(bind)
    for b in rig.data.bones:
        n = b.name.removeprefix("Bip01 ")
        if "Finger" in n:
            up = b.parent.name.removeprefix("Bip01 ")
            _, place = in_parent(bind, n, up)
            turn = in_parent(hands, n, up)[0]
            curled[n] = (curled[up][0] @ turn, curled[up][1] + curled[up][0] @ place)
    move = {n: curled[n][0] @ bind[n][0].inverted() for n in bind}

    def owner(bone):
        while bone.name.removeprefix("Bip01 ") not in BONES:
            bone = bone.parent
        return BONES.index(bone.name.removeprefix("Bip01 "))

    owners = {b.name: owner(b) for b in rig.data.bones}
    parts = []
    for part, obj in pieces(meshes):
        if part != "opacity":
            decimate(obj, BODY_TRIANGLES if part == "body" else HEAD_TRIANGLES)
        mesh, groups, world = obj.data, obj.vertex_groups, obj.matrix_world
        flat = world.to_3x3().inverted().transposed()

        def vertex(index, loop):
            shares, v = {}, mesh.vertices[index]
            place, normal = TO_GAME @ (world @ v.co), TO_GAME @ (flat @ mesh.corner_normals[loop].vector).normalized()
            total = sum(g.weight for g in v.groups) or 1
            moved, turned = Vector(), Vector()
            for g in v.groups:
                bone = groups[g.group].name
                n = bone.removeprefix("Bip01 ")
                shares[owners[bone]] = shares.get(owners[bone], 0) + g.weight
                moved += (g.weight / total) * (curled[n][1] + move[n] @ (place - bind[n][1]))
                turned += (g.weight / total) * (move[n] @ normal)
            best = sorted(shares.items(), key=lambda s: -s[1])[:2]
            if len(best) == 1:
                best.append((best[0][0], 0))
            return moved, turned.normalized(), best[0][0], best[1][0], best[0][1] / (best[0][1] + best[1][1])

        box = hair_box(i) if part == "opacity" else photo_box(i, part)
        parts.append(corners(obj, box, vertex))
    for bone in BONES:
        out.metres(in_parent(bind, bone, parent_of(bone))[1])
        out.metres(bind[bone][1])
        out.turn(bind[bone][0])
    print("PERSON", name, *write_mesh(out, parts), f"pelvis {bind['Pelvis'][1].y:.2f}")


def write_clip(out, downloads, name, file, start, end):
    rig, _ = load(downloads / f"{file}.max.fbx")
    scene = bpy.context.scene
    first, last = rig.animation_data.action.frame_range
    step = scene.render.fps / FPS
    walking = name.startswith("walk")
    begin, stop = first + start * scene.render.fps, last if end is None else first + end * scene.render.fps
    count = round((stop - begin) / step)
    fade = 0 if walking or name == "sip" else FPS

    def sample(n):
        t = begin + (stop - begin) * n / count
        scene.frame_set(int(t), subframe=t % 1)
        return pose(rig)

    frames = [sample(n) for n in range(count + fade)]
    # Turn it so that it faces -Z on average, and stand it on the spot.
    if walking:
        way = sample(count)["Pelvis"][1] - frames[0]["Pelvis"][1]
    else:
        way = Vector()
        for f in frames:
            way += Vector((0, 1, 0)).cross(f["R Thigh"][1] - f["L Thigh"][1])
    level = Quaternion((0, 1, 0), np.arctan2(way.x, way.z) * -1 + np.pi)
    middle = sum((f["Pelvis"][1] for f in frames), Vector()) / len(frames)
    keys = []
    for n, f in enumerate(frames):
        place = f["Pelvis"][1] - middle
        if walking:
            place -= Vector((way.x, 0, way.z)) * (n / count - (count - 1) / 2 / count)
        place.y += middle.y
        turns = [level @ f["Pelvis"][0]] + [in_parent(f, b, parent_of(b))[0] for b in BONES[1:]]
        keys.append((level @ place, turns))
    # The last second fades into what came before the first key.
    out_keys = keys[:count]
    for n in range(fade):
        k = n / fade
        tail, head = keys[count + n], keys[n]
        out_keys[n] = (tail[0].lerp(head[0], k), [a.slerp(b if a.dot(b) >= 0 else -b, k) for a, b in zip(tail[1], head[1])])
    out.add("H", count)
    out.add("h", round(Vector((way.x, 0, way.z)).length * 8192) if walking else 0)
    for place, turns in out_keys:
        out.metres(place)
        for q in turns:
            out.turn(q)
    print("CLIP", name, count, "keys", f"pelvis {middle.y:.2f}", f"stride {way.length:.2f}" if walking else "")


def write_car(out, downloads, i):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.wm.obj_import(filepath=str(next(downloads.glob(f"cars/**/{CARS[i][0]}"))))
    parts = []
    for obj in [o for o in bpy.data.objects if o.type == "MESH"]:
        mesh, world = obj.data, obj.matrix_world

        def vertex(index, loop):
            return TO_GAME @ (world @ mesh.vertices[index].co) * CAR_SCALE, TO_GAME @ (world.to_3x3() @ mesh.corner_normals[loop].vector).normalized(), 0, 0, 1

        parts.append(corners(obj, car_box(i), vertex))
    print("CAR", CARS[i][0], *write_mesh(out, parts))


def main(downloads, target):
    out = Out()
    out.add("H", len(PEOPLE), len(BONES), len(CLIPS), len(CARS))
    out.add("h", *(-1 if parent_of(b) is None else BONES.index(parent_of(b)) for b in BONES))
    rig, _ = load(downloads / "f_idle_neutral_01.max.fbx")
    bpy.context.scene.frame_set(30)
    hands = pose(rig)
    for i in range(len(PEOPLE)):
        write_person(out, downloads, i, hands)
    for clip in CLIPS:
        write_clip(out, downloads, *clip)
    for i in range(len(CARS)):
        write_car(out, downloads, i)
    target.write_text(base64.b64encode(out.data).decode())
    print("WROTE", target, len(out.data), "bytes before base64")


here = sys.argv[sys.argv.index("--") + 1:]
main(Path(here[0]), Path(here[1]))
