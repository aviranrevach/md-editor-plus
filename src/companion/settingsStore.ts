import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_SETTINGS, SETTING_KEYS, type SettingKey } from '../host/settings';

/** Display settings in a small JSON file, shared by every companion window. */
export class SettingsStore {
  constructor(private readonly file: string) {}

  private read(): Partial<Record<SettingKey, unknown>> {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown;
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  getAll(): Record<SettingKey, unknown> {
    const stored = this.read();
    const out = {} as Record<SettingKey, unknown>;
    for (const k of SETTING_KEYS) {
      const v = stored[k];
      // Only accept a stored value of the same type as the default.
      out[k] = v !== undefined && typeof v === typeof DEFAULT_SETTINGS[k] ? v : DEFAULT_SETTINGS[k];
    }
    return out;
  }

  update(key: SettingKey, value: unknown): void {
    const stored = this.read();
    if (value === undefined) delete stored[key];
    else stored[key] = value;
    this.write(stored);
  }

  private write(data: Record<string, unknown>): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.file);
  }
}
