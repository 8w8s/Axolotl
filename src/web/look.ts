const KEY = "axolotl.theme";
const SEEDS = ["#E0487A", "#7C5CFF", "#00897B", "#C76A00"];
const SCHEMES = ["auto", "light", "dark"];
const MORPHS = ["soft-burst", "9-sided-cookie", "flower", "pill", "sunny", "puffy", "4-sided-cookie", "gem"];

/** Material You color and scheme pickers, plus the hero shape morph. */
export function initLook(theme: HTMLElement, seedButton: HTMLElement, schemeButton: HTMLElement): void {
  let seed = 0;
  let scheme = 0;
  try {
    const [savedSeed, savedScheme] = (localStorage.getItem(KEY) ?? "").split(",");
    seed = Math.max(0, SEEDS.indexOf(savedSeed ?? ""));
    scheme = Math.max(0, SCHEMES.indexOf(savedScheme ?? ""));
  } catch {
    // Storage can be blocked; defaults apply.
  }
  const apply = (): void => {
    theme.setAttribute("color", SEEDS[seed]!);
    theme.setAttribute("scheme", SCHEMES[scheme]!);
    schemeButton.setAttribute("aria-label", `Color scheme: ${SCHEMES[scheme]}`);
  };
  const save = (): void => {
    apply();
    try {
      localStorage.setItem(KEY, `${SEEDS[seed]},${SCHEMES[scheme]}`);
    } catch {
      // Choice lasts for this page only.
    }
  };
  seedButton.addEventListener("click", () => { seed = (seed + 1) % SEEDS.length; save(); });
  schemeButton.addEventListener("click", () => { scheme = (scheme + 1) % SCHEMES.length; save(); });
  apply();

  const shapes = document.querySelectorAll<HTMLElement>(".hero-shapes m3e-shape");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let step = 0;
  setInterval(() => {
    if (reduced.matches || document.hidden || !shapes[0]?.offsetParent) return;
    step += 1;
    shapes.forEach((shape, index) => shape.setAttribute("name", MORPHS[(step + index * 3) % MORPHS.length]!));
  }, 2400);
}
