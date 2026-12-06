/** Source of unique identifiers (command ids); injected so tests are deterministic. */
export interface IdGenerator {
  next(): string;
}
