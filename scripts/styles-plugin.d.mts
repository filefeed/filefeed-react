export function scopeSelector(selector: string): string;
export function scopeCss(css: string): string;
export function buildStyles(): Promise<string>;
export function stylesPlugin(): {
  name: string;
  resolveId(id: string): string | null;
  load(id: string): Promise<string | null>;
};
