import { JunctionNotFoundError } from '../errors.js';
import type { JunctionRecord, JunctionRepository } from '../ports/junction-repository.js';

export class GetJunction {
  constructor(private readonly junctions: JunctionRepository) {}

  async execute(id: string): Promise<JunctionRecord> {
    const junction = await this.junctions.findById(id);
    if (!junction) throw new JunctionNotFoundError(id);
    return junction;
  }
}
