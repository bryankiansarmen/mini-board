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

function luminance(theme: Record<string, string>, token: string): number {
  const value = theme[token];
  if (!value) throw new Error(`${token} is not defined`);
  const hex = value.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (!hex) throw new Error(`${token} is not a six digit hex color: ${value}`);
  const [r, g, b] = [0, 2, 4].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(
  theme: Record<string, string>,
  foreground: string,
  background: string,
): number {
  const [high, low] = [
    luminance(theme, foreground),
    luminance(theme, background),
  ].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const pairs = [
  ...["accent", "danger", "warning"].map((name) => [
    `--color-on-${name}`,
    `--color-${name}`,
  ]),
  ...["primary", "secondary"].flatMap((text) =>
    ["bg", "surface", "surface-raised"].map((background) => [
      `--color-text-${text}`,
      `--color-${background}`,
    ]),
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
    sources.filter(({ text }) => /\btext-white\b/.test(text)).map((s) => s.file),
  ).toEqual([]);
});
