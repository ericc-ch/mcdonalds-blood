"""Who and what is in the restaurant, and where their photos sit in the picture. Same order as blood/diner."""

# Rocketbox avatar, what its textures are called, and whether its hair has a texture of its own
PEOPLE = [
    ("Female_Adult_17", "f006", True),  # cashier
    ("Male_Adult_08", "m014", True),  # cook
    ("Male_Adult_13", "m010", False),  # has been choosing since lunch
    ("Female_Adult_08", "f008", True),  # walks around
    ("Male_Adult_03", "m004", True),  # the rest eat
    ("Male_Adult_17", "m022", False),
    ("Female_Adult_03", "f003", True),
    ("Male_Adult_12", "m007", False),
]
# Movements: name, Rocketbox file, first and last second. All go round and round, except `sip`: a cup on its way to the mouth.
CLIPS = [
    ("walk_f", "f_walk_neutral_01", 0, None), ("walk_m", "m_walk_neutral_01", 0, None),
    ("stand_f", "f_idle_neutral_01", 1, 7), ("wait_m", "m_idle_waiting_01", 1, 8),
    ("cook", "m_work_table", 1, 6),
    ("sit_f", "f_sit_table_idle_neutral_01", 4, 10), ("sit_m", "m_sit_table_idle_neutral_01", 4, 10),
    ("sip", "f_drink_drinking", 1.5, 4.2),
]
# From PSX Style Cars
CARS = [("Car.obj", "car.png"), ("Car5.obj", "car5.png"), ("Car4.obj", "car4.png"), ("Car3.obj", "car3.png"), ("Car8.obj", "Car8.png"), ("Car2.obj", "car2.png")]

CELL = 512
WIDTH = 4 * CELL
HAIR_Y = 4 * CELL
CARS_Y = HAIR_Y + 256
HEIGHT = CARS_Y + 128


def photo_box(i, part):
    """x, y, width, height"""
    return (i % 4 * CELL, (i // 4 * 2 + (part == "head")) * CELL, CELL, CELL)


def hair_box(i):
    return (i * 256, HAIR_Y, 256, 256)


def car_box(i):
    return (i * 128, CARS_Y, 128, 128)
