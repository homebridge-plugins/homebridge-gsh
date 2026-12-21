export interface DisplayChoice {
  name: string;
  chosen: boolean;
  /** On the network when last looked */
  found: boolean;
}

/**
 * The displays to offer on the settings page: those found, and those chosen before that were not found
 * @param found - names of the displays found on the network
 * @param chosen - names in the doorbellDisplays setting
 */
export function displayChoices(found: string[], chosen: string[] = []): DisplayChoice[] {
  const key = (name: string) => name.trim().toLowerCase();
  const chosenKeys = new Set(chosen.map(key));
  const foundKeys = new Set(found.map(key));
  return [
    ...found.map(name => ({ name, chosen: chosenKeys.has(key(name)), found: true })),
    ...chosen.filter(name => !foundKeys.has(key(name))).map(name => ({ name, chosen: true, found: false })),
  ];
}

/**
 * The doorbellDisplays setting after a display is ticked or unticked; other names keep their place and spelling
 * @param chosen - names in the setting now
 * @param name - the display
 * @param on - ticked
 */
export function toggleDisplay(chosen: string[] = [], name: string, on: boolean): string[] {
  const rest = chosen.filter(x => x.trim().toLowerCase() !== name.trim().toLowerCase());
  return on ? [...rest, name] : rest;
}
