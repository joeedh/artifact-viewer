/** Where the settings are kept. `localStorage` is one. */
export type SettingsStore = Pick<Storage, "getItem" | "setItem">;

/** The store `get` answers, or undefined where the browser forbids it. */
export function storeOrNone(get: () => SettingsStore): SettingsStore | undefined {
  try {
    return get();
  } catch {
    return undefined;
  }
}

/** What lies behind an image or a model. */
export const Backdrops = { GREY: 0, BLACK: 1, WHITE: 2, CHECKER: 3 };

const KEY = "artifact-viewer.settings";

/** What the person chose, kept between runs in this browser. */
export class Settings {
  private _follow = true;
  private _backdrop = Backdrops.GREY;

  constructor(private readonly store?: SettingsStore) {
    try {
      const saved = JSON.parse(store?.getItem(KEY) ?? "{}") as Record<string, unknown>;
      this._follow = saved.follow !== false;
      this._backdrop = Object.values(Backdrops).find((b) => b === saved.backdrop) ?? 0;
    } catch {
      // damaged settings are replaced at the next change
    }
  }

  /** Whether a new artifact opens as it arrives. */
  get follow() {
    return this._follow;
  }
  set follow(on: boolean) {
    this._follow = on;
    this.save();
  }

  get backdrop() {
    return this._backdrop;
  }
  set backdrop(value: number) {
    this._backdrop = value;
    this.save();
  }

  private save() {
    try {
      const { follow, backdrop } = this;
      this.store?.setItem(KEY, JSON.stringify({ follow, backdrop }));
    } catch {
      // a full or forbidden store loses the choice at the next run, and nothing else
    }
  }
}
