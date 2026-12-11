// 人の名簿の op：人を足す・直す（AI と人）、だれか分からない発言者を人に結ぶ（人）。
// 名前と別名は名簿の中で重ねない（取り込みの発言者を 1 人に決めるため）。足した・別名を変えた人には、その名前の発言を結ぶ。
import { type PersonId, personId } from '../ids';
import type { Person, PersonSide, State } from '../model';
import { PERSON_SIDE_LABELS } from '../model';
import { meOf, nameKey, personByName, personKeys } from '../people';
import { fail, ok, type Result } from '../result';
import { personText } from './changes';
import { defineRef, findPerson, personOf } from './refs';
import type { AiSteps, HumanSteps, Step } from './run';

interface PersonFields {
  readonly name: string;
  readonly org: string;
  readonly role: string;
  readonly side: PersonSide;
  readonly decider: boolean;
  readonly aliases: readonly string[];
}

type PersonPatch = Partial<PersonFields>;

/** 名前・別名が、ほかの人の名前・別名と重ならないか。me は 1 人だけ */
function checkPerson(
  s: State,
  fields: Pick<PersonFields, 'name' | 'aliases' | 'side'>,
  self?: PersonId,
): Result<null, string> {
  const errors: string[] = [];
  for (const name of [fields.name, ...fields.aliases]) {
    const hit = personByName(s, name, self);
    if (!hit.ok) errors.push(...hit.errors);
    else if (hit.value) errors.push(`「${name}」は、もう ${hit.value.id}「${hit.value.name}」の名前か別名です`);
  }
  const me = meOf(s);
  if (fields.side === 'me' && me && me.id !== self)
    errors.push(`あなた（立場 me）は ${me.id}「${me.name}」がいます（me は 1 人だけ）`);
  return errors.length ? fail(...errors) : ok(null);
}

/** だれか分からない発言（by が null）のうち、その人の名前・別名に当たるものを、その人の発言にする。結んだ数 */
function linkSpeakers(s: State, person: Person): number {
  const keys = personKeys(person);
  let n = 0;
  for (const m of Object.values(s.messages)) {
    if (m.by !== null || m.name === null || !keys.has(nameKey(m.name))) continue;
    m.by = person.id;
    m.name = null;
    n += 1;
  }
  return n;
}

const linkedText = (n: number): string => (n ? `（だれか分からない発言 ${n} 件をこの人にした）` : '');

const uniqueAliases = (aliases: readonly string[]): string[] => {
  const seen = new Set<string>();
  return aliases.filter((a) => !seen.has(nameKey(a)) && seen.add(nameKey(a)));
};

function addPerson(s: State, fields: PersonFields, now: string): Result<{ person: Person; linked: number }, string> {
  const checked = checkPerson(s, fields);
  if (!checked.ok) return checked;
  s.seq.person += 1;
  const person: Person = {
    id: personId(s.seq.person),
    name: fields.name,
    org: fields.org,
    role: fields.role,
    side: fields.side,
    decider: fields.decider,
    aliases: uniqueAliases(fields.aliases),
    created: now,
    updated: now,
  };
  s.people[person.id] = person;
  return ok({ person, linked: linkSpeakers(s, person) });
}

function updatePerson(s: State, person: Person, patch: PersonPatch, now: string): Result<number, string> {
  const next = {
    name: patch.name ?? person.name,
    aliases: patch.aliases ? uniqueAliases(patch.aliases) : person.aliases,
    side: patch.side ?? person.side,
  };
  const checked = checkPerson(s, next, person.id);
  if (!checked.ok) return checked;
  Object.assign(person, {
    ...next,
    org: patch.org ?? person.org,
    role: patch.role ?? person.role,
    decider: patch.decider ?? person.decider,
    updated: now,
  });
  return ok(patch.name !== undefined || patch.aliases !== undefined ? linkSpeakers(s, person) : 0);
}

const addedText = (s: State, person: Person, linked: number): string =>
  `${personText(s, person.id)}（${PERSON_SIDE_LABELS[person.side]}）を名簿に足した${linkedText(linked)}`;

export const personAiSteps: Pick<AiSteps, 'add_person' | 'update_person'> = {
  add_person(run, op): Step {
    const r = addPerson(run.s, op, run.ctx.now);
    if (!r.ok) return r;
    const ref = defineRef(run.refs, op.ref, r.value.person.id);
    return ref.ok ? ok([addedText(run.s, r.value.person, r.value.linked)]) : ref;
  },
  update_person(run, op): Step {
    const person = personOf(run.s, op.person, run.refs);
    if (!person.ok) return person;
    const r = updatePerson(run.s, person.value, op, run.ctx.now);
    return r.ok ? ok([`${personText(run.s, person.value.id)}を直した${linkedText(r.value)}`]) : r;
  },
};

export const personHumanSteps: Pick<HumanSteps, 'add_person' | 'update_person' | 'link_speaker'> = {
  add_person: {
    apply: (run, op) => {
      const r = addPerson(run.s, op, run.ctx.now);
      return r.ok ? ok(null) : r;
    },
    // 変更の文は適用した直後の名簿で作る（足した人は、いちばん新しい ID）
    describe: (s, op) => {
      const person = s.people[personId(s.seq.person)];
      return person ? addedText(s, person, 0) : `「${op.name}」を名簿に足した`;
    },
    issues: () => [],
  },
  update_person: {
    apply: (run, op) => {
      const person = findPerson(run.s, op.person);
      if (!person.ok) return person;
      const r = updatePerson(run.s, person.value, op, run.ctx.now);
      return r.ok ? ok(null) : r;
    },
    describe: (s, op) => `${personText(s, op.person)}を直した`,
    issues: () => [],
  },
  link_speaker: {
    apply: (run, op) => {
      const person = findPerson(run.s, op.person);
      if (!person.ok) return person;
      const known = personKeys(person.value).has(nameKey(op.name));
      const r = updatePerson(
        run.s,
        person.value,
        known ? { aliases: person.value.aliases } : { aliases: [...person.value.aliases, op.name] },
        run.ctx.now,
      );
      return r.ok ? ok(null) : r;
    },
    describe: (s, op) => `発言者「${op.name}」を ${personText(s, op.person)}に結んだ`,
    issues: () => [],
  },
};
