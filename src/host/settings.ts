// Display settings shared by every host. The VS Code host reads and writes them
// through workspace.getConfiguration('mdEditorPlus'); the companion host keeps
// them in a JSON file. The defaults here must match package.json.

export const DEFAULT_SETTINGS = {
  theme: 'light',
  font: 'sans',
  textSize: 'm',
  pageWidth: 800,
  fullWidth: false,
  alwaysDarkCode: false,
  alwaysDarkDiagram: false,
  alwaysDarkSource: false,
  sourceFullWidth: false,
  shortenCodeSnippets: false,
  smartTypography: true,
  showImagePaths: true,
  outlineVisible: false,
  structureMapVisible: false,
  frontmatterVisible: true,
  sourceWordWrap: false,
} as const;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;
export type SettingsValues = { [K in SettingKey]: (typeof DEFAULT_SETTINGS)[K] extends boolean ? boolean : (typeof DEFAULT_SETTINGS)[K] extends number ? number : string };

/** Keys saved by "Save view as default" and cleared by "Reset". */
export const VIEW_DEFAULT_KEYS: SettingKey[] = [
  'theme', 'font', 'textSize', 'pageWidth', 'fullWidth', 'alwaysDarkCode', 'alwaysDarkDiagram',
  'alwaysDarkSource', 'sourceFullWidth', 'shortenCodeSnippets', 'smartTypography', 'showImagePaths',
];

export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];
