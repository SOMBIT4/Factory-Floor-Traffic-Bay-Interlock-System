import type { JunctionRecord, JunctionRepository } from '../ports/junction-repository.js';

export class ListJunctions {
  constructor(private readonly junctions: JunctionRepository) {}

  execute(): Promise<JunctionRecord[]> {
    return this.junctions.list();
  }
}
