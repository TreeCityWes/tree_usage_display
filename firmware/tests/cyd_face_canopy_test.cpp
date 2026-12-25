// Canopy on the CYD: the golden table, the leaf arithmetic, and the draw budget.
#include "face_scenes.h"

int main(int argc, char** argv) {
  const Scenes s = loadScenes();
  const auto draw = [](auto& d, const CydRect& box, const CydFaceFeed* f, int n, const CydFaceInk& ink) { cydFaceCanopy(d, box, f, n, ink); };
  if (argc == 3 && !strcmp(argv[1], "--svg")) return sceneSvg(s, argv[2], draw);
  return 0;
}
