export type DynamicFormatter = (...groups: string[]) => string;

export interface LocaleBundle {
  messages: Record<string, string>;
  dynamic: readonly DynamicFormatter[];
}
