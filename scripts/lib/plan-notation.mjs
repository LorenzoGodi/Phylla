// Parser for the plan notation of the spec's Appendix A (`renderPlan` output), used to compare plans
// independently of arm order. Pure.
//   ( , ) fork · { , , } rake · trailing ~ dashed · [status: contesting studies]
//   leaf marks: ^ entangled_nested · ° entangled_unresolved · ? unplaced

const MARKS = new Set(['^', '°', '?']);

/**
 * Parses one plan (the part after `Name = `). `names` lists every display name that can appear as a leaf;
 * names may contain spaces and parentheses, so leaves are matched against it (longest first).
 */
export function parsePlan(text, names) {
  const sorted = [...new Set(names)].sort((a, b) => b.length - a.length);
  let i = 0;
  const fail = (reason) => {
    throw new Error(`notazione del piano: ${reason} a ${i} in «${text}»`);
  };
  const leafEnds = (pos) =>
    pos >= text.length || MARKS.has(text[pos]) || text[pos] === ',' || text[pos] === ')' || text[pos] === '}';
  const arm = () => {
    const open = text[i];
    if (open === '(' || open === '{') {
      i++;
      const arms = [arm()];
      while (text.startsWith(', ', i)) {
        i += 2;
        arms.push(arm());
      }
      const close = text[i];
      if ((open === '(' && close !== ')') || (open === '{' && close !== '}')) fail('chiusura attesa');
      i++;
      let dashed = false;
      if (text[i] === '~') {
        dashed = true;
        i++;
      }
      if (text[i] !== '[') fail('stato atteso');
      const end = text.indexOf(']', i);
      if (end < 0) fail('stato non chiuso');
      const [status, studies = ''] = text.slice(i + 1, end).split(': ');
      i = end + 1;
      return {
        shape: open === '(' ? 'fork' : 'rake',
        dashed,
        status,
        studies: studies.split(' ').filter(Boolean),
        arms
      };
    }
    const name = sorted.find((candidate) => text.startsWith(candidate, i) && leafEnds(i + candidate.length));
    if (!name) fail('nome sconosciuto');
    i += name.length;
    const mark = MARKS.has(text[i]) ? text[i++] : '';
    return { name, mark };
  };
  const root = arm();
  if (i !== text.length) fail('dati in eccesso');
  return root;
}

/** Canonical string of a parsed plan: arms sorted, so two plans compare equal iff topology, marks and strokes agree. */
export function canonicalPlan(node) {
  if (node.name != null) return `${node.name}${node.mark}`;
  const arms = node.arms.map(canonicalPlan).sort();
  const [open, close] = node.shape === 'rake' ? ['{', '}'] : ['(', ')'];
  const studies = node.studies.length ? `: ${[...node.studies].sort().join(' ')}` : '';
  return `${open}${arms.join(', ')}${close}${node.dashed ? '~' : ''}[${node.status}${studies}]`;
}
