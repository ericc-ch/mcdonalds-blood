{
  description = "McDonnell dev shell: the pinned Blood toolchain, wasm-ld and what a deploy needs";

  # bloodbend packages the Blood release this project locks in package.lock (v0.0.25).
  inputs.bloodbend.url = "github:ericc-ch/bloodbend";
  inputs.nixpkgs.follows = "bloodbend/nixpkgs";

  outputs =
    { nixpkgs, bloodbend, ... }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
    in
    {
      devShells.${system}.default = pkgs.mkShellNoCC {
        packages = [
          bloodbend.packages.${system}.blood
          pkgs.lld
          pkgs.bun
          # Fly builds the image, but Alchemy drives that build through buildx. No Docker daemon needed.
          pkgs.docker-client
        ];
      };
    };
}
