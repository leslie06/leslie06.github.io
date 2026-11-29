import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PERSONA, PERSONAS, wearFor } from './Persona';

const dir = path.resolve(__dirname, '../../public/models/characters');

describe('personas', () => {
  it('every persona has a model in the cast manifest, and its file is there', () => {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'cast.json'), 'utf8')) as { characters: Record<string, { file: string }> };
    for (const id of PERSONAS) {
      const e = m.characters[PERSONA[id].model];
      expect(e, id).toBeTruthy();
      expect(fs.existsSync(path.join(dir, e.file)), e.file).toBe(true);
    }
  });

  it('the player\'s own wear goes over the persona\'s; what they left unset keeps it', () => {
    const cab = { ...PERSONA.cabbie, wear: { glasses: 'aviator' } };
    expect(wearFor(cab, {}).glasses).toBe('aviator');
    expect(wearFor(cab, { glasses: null, hat: 'cap' })).toEqual({ glasses: 'aviator', hat: 'cap' });
    expect(wearFor(cab, { glasses: 'round' }).glasses).toBe('round');
    expect(wearFor(PERSONA.chenye, { jacket: '#ff0000' })).toEqual({ jacket: '#ff0000' });
  });

  it('heads are a head: eyes below the band, the forehead in front of the band\'s centre', () => {
    for (const id of PERSONAS) {
      const h = PERSONA[id].head;
      expect(h.eyeY).toBeGreaterThan(1.5);
      expect(h.eyeY).toBeLessThan(h.cy);
      expect(h.faceZ).toBeGreaterThan(h.cz);
    }
  });
});
