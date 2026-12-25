import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const root = process.cwd();
const css = readFileSync(path.join(root, "app/globals.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function themeBlock(selector: RegExp, name: string): Record<string, string> {
  const body = css.match(selector)?.[1];
  if (!body) throw new Error(`No ${name} block found in app/globals.css`);
  return Object.fromEntries(
    [...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, value]) => [
      key,
      value.replace(/\s+/g, " ").trim(),
    ]),
  );
}

const light = themeBlock(/^:root\s*\{([^}]*)\}/m, ":root");
const dark = themeBlock(
  /^\[data-theme="dark"\]\s*\{([^}]*)\}/m,
  '[data-theme="dark"]',
);
const systemDark = themeBlock(
  /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/,
  "prefers-color-scheme: dark",
);

function channels(theme: Record<string, string>, token: string): number[] {
  const value = theme[token];
  if (!value) throw new Error(`${token} is not defined`);
  const hex = value.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (!hex) throw new Error(`${token} is not a six digit hex color: ${value}`);
  return [0, 2, 4].map((start) => parseInt(hex.slice(start, start + 2), 16));
}

function luminance(color: number[]): number {
  const [r, g, b] = color.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(first: number, second: number): number {
  const [high, low] = [first, second].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

function contrast(
  theme: Record<string, string>,
  foreground: string,
  background: string,
): number {
  return ratio(
    luminance(channels(theme, foreground)),
    luminance(channels(theme, background)),
  );
}

// An element faded to `alpha` shows its own colors mixed with what is behind it.
function fadedContrast(
  theme: Record<string, string>,
  foreground: string,
  fill: string,
  backdrop: string,
  alpha: number,
): number {
  const behind = channels(theme, backdrop);
  const [text, surface] = [foreground, fill].map((token) =>
    luminance(
      channels(theme, token).map(
        (channel, index) => channel * alpha + behind[index] * (1 - alpha),
      ),
    ),
  );
  return ratio(text, surface);
}

const backgrounds = ["bg", "surface", "surface-raised"].map(
  (name) => `--color-${name}`,
);

const pairs = [
  ...["accent", "danger", "warning"].map((name) => [
    `--color-on-${name}`,
    `--color-${name}`,
  ]),
  ...["text-primary", "text-secondary", "danger"].flatMap((text) =>
    backgrounds.map((background) => [`--color-${text}`, background]),
  ),
];

function sourceFiles(directory: string): string[] {
  return readdirSync(path.join(root, directory), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((file) => /\.(tsx?|css)$/.test(file))
    .map((file) => path.join(directory, file));
}

const sources = [...sourceFiles("app"), ...sourceFiles("components")].map(
  (file) => ({ file, text: readFileSync(path.join(root, file), "utf8") }),
);

describe.each([
  ["light", light],
  ["dark", dark],
  ["system dark", systemDark],
])("%s theme contrast", (_, theme) => {
  test.each(pairs)("%s on %s meets AA", (foreground, background) => {
    expect(contrast(theme, foreground, background)).toBeGreaterThanOrEqual(4.5);
  });

  // The danger button fades to 90% on hover.
  test.each(backgrounds)("hovered danger button on %s meets AA", (backdrop) => {
    expect(
      fadedContrast(
        theme,
        "--color-on-danger",
        "--color-danger",
        backdrop,
        0.9,
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });
});

test("the system preference fallback matches the dark theme", () => {
  expect(Object.keys(dark).length).toBeGreaterThan(0);
  expect(systemDark).toEqual(dark);
});

test("every color variable in use is defined", () => {
  const used = sources.flatMap(({ file, text }) =>
    [...text.matchAll(/var\((--color-[\w-]+)/g)].map(([, token]) => ({
      file,
      token,
    })),
  );
  expect(used.length).toBeGreaterThan(0);
  expect(used.filter(({ token }) => !(token in light))).toEqual([]);
});

// White fails on the lighter accent, danger and warning colors of the dark theme.
test("no foreground is fixed to white", () => {
  expect(sources.length).toBeGreaterThan(0);
  expect(
    sources
      .filter(({ text }) => /\btext-white\b/.test(text))
      .map((s) => s.file),
  ).toEqual([]);
});
