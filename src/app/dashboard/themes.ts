export type ThemeMode = "light" | "dark";

export type ThemeDefinition = {
  id: string;
  label: string;
  category: string;
  mode: ThemeMode;
  vars: Record<string, string>;
};

const lightBase = {
  "--md-sys-color-on-primary": "#ffffff",
  "--md-sys-color-secondary-container": "#e8eefc",
  "--md-sys-color-on-secondary-container": "#1e3a8a",
  "--md-sys-color-tertiary-container": "#ffdad6",
  "--md-sys-color-on-tertiary-container": "#73342e",
  "--md-sys-color-surface-container-low": "#f3f3fa",
  "--md-sys-color-surface-container-highest": "#e1e2e8",
  "--md-sys-color-on-surface": "#191b20",
  "--md-sys-color-on-surface-variant": "#44474f",
  "--md-sys-color-outline": "#74777f",
  "--md-sys-color-outline-variant": "#c4c6cf",
  "--md-sys-color-error": "#ba1a1a",
  "--md-sys-color-error-container": "#ffdad6",
  "--md-sys-color-shadow": "#000000",
  "--theme-page-background": "#f9f9ff",
  "--theme-background-image": "none",
  "--theme-header-background": "#f9f9ff",
  "--theme-header-text": "#191b20",
  "--theme-header-border": "#c4c6cf",
  "--theme-header-accent": "#415f91"
};

const darkBase = {
  "--md-sys-color-on-primary": "#0b305f",
  "--md-sys-color-secondary-container": "#3e4859",
  "--md-sys-color-on-secondary-container": "#d9e3f8",
  "--md-sys-color-tertiary-container": "#73342e",
  "--md-sys-color-on-tertiary-container": "#ffdad6",
  "--md-sys-color-surface-container-low": "#191b20",
  "--md-sys-color-surface-container-highest": "#33353b",
  "--md-sys-color-on-surface": "#e1e2e8",
  "--md-sys-color-on-surface-variant": "#c4c6d0",
  "--md-sys-color-outline": "#8e9099",
  "--md-sys-color-outline-variant": "#44474f",
  "--md-sys-color-error": "#ffb4ab",
  "--md-sys-color-error-container": "#93000a",
  "--md-sys-color-shadow": "#000000",
  "--theme-page-background": "#111318",
  "--theme-background-image": "linear-gradient(145deg, #111318 0%, #1d2635 100%)",
  "--theme-header-background": "#1d1f25",
  "--theme-header-text": "#e1e2e8",
  "--theme-header-border": "#44474f",
  "--theme-header-accent": "#abc7ff"
};

function createTheme(
  definition: Omit<ThemeDefinition, "vars">,
  vars: Record<string, string>
): ThemeDefinition {
  return { ...definition, vars: { ...(definition.mode === "dark" ? darkBase : lightBase), ...vars } };
}

export const THEMES: ThemeDefinition[] = [
  createTheme(
    { id: "clean", label: "Clean", category: "General", mode: "light" },
    {
      "--md-sys-color-primary": "#415f91",
      "--md-sys-color-primary-container": "#d6e3ff",
      "--md-sys-color-on-primary-container": "#284777",
      "--md-sys-color-surface": "#f9f9ff",
      "--md-sys-color-surface-container": "#ededf4",
      "--md-sys-color-surface-container-high": "#e7e7ee"
    }
  ),
  createTheme(
    { id: "midnight", label: "Midnight", category: "General", mode: "dark" },
    {
      "--md-sys-color-primary": "#abc7ff",
      "--md-sys-color-primary-container": "#284777",
      "--md-sys-color-on-primary-container": "#d6e3ff",
      "--md-sys-color-surface": "#111318",
      "--md-sys-color-surface-container": "#1d1f25",
      "--md-sys-color-surface-container-high": "#282a30"
    }
  ),
  createTheme(
    { id: "spring", label: "Spring", category: "Seasonal", mode: "light" },
    {
      "--md-sys-color-primary": "#3f6b4f",
      "--md-sys-color-primary-container": "#c1f0c9",
      "--md-sys-color-on-primary-container": "#0c3820",
      "--md-sys-color-surface": "#fbfff9",
      "--md-sys-color-surface-container": "#eef7ed",
      "--md-sys-color-surface-container-high": "#e1f0e2",
      "--theme-background-image": "linear-gradient(135deg, #fbfff9 0%, #e8f7e9 55%, #fff8df 100%)",
      "--theme-header-background": "#f1faef",
      "--theme-header-border": "#b8d7ba",
      "--theme-header-accent": "#3f6b4f"
    }
  ),
  createTheme(
    { id: "summer", label: "Summer", category: "Seasonal", mode: "light" },
    {
      "--md-sys-color-primary": "#006874",
      "--md-sys-color-primary-container": "#97f0ff",
      "--md-sys-color-on-primary-container": "#004f58",
      "--md-sys-color-surface": "#f7fdff",
      "--md-sys-color-surface-container": "#e5f5f8",
      "--md-sys-color-surface-container-high": "#d7edf1",
      "--theme-background-image": "linear-gradient(135deg, #f7fdff 0%, #dff7fb 52%, #fff4d6 100%)",
      "--theme-header-background": "#e9f9fb",
      "--theme-header-border": "#a8d7dc",
      "--theme-header-accent": "#006874"
    }
  ),
  createTheme(
    { id: "autumn", label: "Autumn", category: "Seasonal", mode: "light" },
    {
      "--md-sys-color-primary": "#8c4a24",
      "--md-sys-color-primary-container": "#ffdbbf",
      "--md-sys-color-on-primary-container": "#703716",
      "--md-sys-color-surface": "#fffaf6",
      "--md-sys-color-surface-container": "#f8eee7",
      "--md-sys-color-surface-container-high": "#f0e1d7",
      "--theme-background-image": "linear-gradient(135deg, #fffaf6 0%, #f8e6d5 58%, #fff1bd 100%)",
      "--theme-header-background": "#fff4eb",
      "--theme-header-border": "#e0bfa4",
      "--theme-header-accent": "#8c4a24"
    }
  ),
  createTheme(
    { id: "winter", label: "Winter", category: "Seasonal", mode: "light" },
    {
      "--md-sys-color-primary": "#46617a",
      "--md-sys-color-primary-container": "#cde5ff",
      "--md-sys-color-on-primary-container": "#2d4961",
      "--md-sys-color-surface": "#f8fbff",
      "--md-sys-color-surface-container": "#eaf2fa",
      "--md-sys-color-surface-container-high": "#dfeaf4",
      "--theme-background-image": "linear-gradient(145deg, #f8fbff 0%, #e5f0fa 58%, #ffffff 100%)",
      "--theme-header-background": "#eef6fd",
      "--theme-header-border": "#bfd2e3",
      "--theme-header-accent": "#46617a"
    }
  ),
  createTheme(
    { id: "festive", label: "Festive", category: "Holiday", mode: "light" },
    {
      "--md-sys-color-primary": "#9b2c2c",
      "--md-sys-color-primary-container": "#ffd9d5",
      "--md-sys-color-on-primary-container": "#761c1c",
      "--md-sys-color-surface": "#fffafa",
      "--md-sys-color-surface-container": "#f8eceb",
      "--md-sys-color-surface-container-high": "#f1dddd",
      "--theme-background-image": "linear-gradient(135deg, #fffafa 0%, #fbe9e6 52%, #edf7ee 100%)",
      "--theme-header-background": "#fff4f1",
      "--theme-header-border": "#e3bdb9",
      "--theme-header-accent": "#9b2c2c"
    }
  ),
  createTheme(
    { id: "valentines", label: "Valentine's", category: "Occasion", mode: "light" },
    {
      "--md-sys-color-primary": "#a33b62",
      "--md-sys-color-primary-container": "#ffd9e5",
      "--md-sys-color-on-primary-container": "#7f2349",
      "--md-sys-color-surface": "#fff9fb",
      "--md-sys-color-surface-container": "#faedf2",
      "--md-sys-color-surface-container-high": "#f3dfe7",
      "--theme-background-image": "linear-gradient(135deg, #fff9fb 0%, #fde8f0 55%, #fff1e9 100%)",
      "--theme-header-background": "#fff2f7",
      "--theme-header-border": "#e7becd",
      "--theme-header-accent": "#a33b62"
    }
  ),
  createTheme(
    { id: "harvest", label: "Harvest", category: "Holiday", mode: "light" },
    {
      "--md-sys-color-primary": "#765021",
      "--md-sys-color-primary-container": "#ffdda9",
      "--md-sys-color-on-primary-container": "#5c3c0d",
      "--md-sys-color-surface": "#fffaf2",
      "--md-sys-color-surface-container": "#f8efdf",
      "--md-sys-color-surface-container-high": "#f0e2c9",
      "--theme-background-image": "linear-gradient(135deg, #fffaf2 0%, #f9e9c7 58%, #f3ddbd 100%)",
      "--theme-header-background": "#fff5e3",
      "--theme-header-border": "#dfc292",
      "--theme-header-accent": "#765021"
    }
  )
];

export const DEFAULT_THEME_ID = "clean";

export function getTheme(id: string): ThemeDefinition {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}
