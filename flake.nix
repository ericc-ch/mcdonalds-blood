{
  description = "McDonnell dev shell: the pinned Blood toolchain, wasm-ld and what tests and deploys need";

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
          pkgs.nodejs
        ];
        # Keep @playwright/test in package.json at this package's version, or it will not find the browser.
        PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers-chromium;
      };
    };
}
