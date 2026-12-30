{
  description = "McDonnell dev shell: the pinned Blood toolchain, wasm-ld and what tests and deploys need";

  # bloodbend knows how to package Blood. The release is the one this project locks in package.lock.
  inputs.bloodbend.url = "github:ericc-ch/bloodbend";
  inputs.bloodbend.inputs.blood-src.url = "github:anomalyco/blood/v0.0.28";
  inputs.nixpkgs.follows = "bloodbend/nixpkgs";

  outputs =
    { nixpkgs, bloodbend, ... }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      blood = bloodbend.packages.${system}.blood.overrideAttrs (final: _: {
        version = "0.0.28";
        src = pkgs.fetchurl {
          url = "https://github.com/anomalyco/blood/releases/download/v${final.version}/blood-${final.version}-linux-x86_64.tar.gz";
          sha256 = "6722f48ec0407017595c0539682077132385607710f1657e3766884a6483365b";
        };
      });
    in
    {
      devShells.${system}.default = pkgs.mkShellNoCC {
        packages = [
          blood
          pkgs.lld
          pkgs.bun
          pkgs.nodejs
        ];
        # Keep @playwright/test in package.json at this package's version, or it will not find the browser.
        PLAYWRIGHT_BROWSERS_PATH = pkgs.playwright-driver.browsers-chromium;
      };
    };
}
