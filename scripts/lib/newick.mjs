// Iterative newick parser and tree index. Pure.

export class NewickError extends Error {
  constructor(pos, reason) {
    super(`newick: ${reason} (posizione ${pos})`);
    this.name = 'NewickError';
    this.pos = pos;
    this.reason = reason;
  }
}

const makeNode = () => ({ label: '', children: [] });
const STOP = new Set([',', '(', ')', ':', ';', '[']);
const isSpace = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t';

/**
 * Parses a newick string into `{label, children}` nodes. Keeps unary nodes and internal labels,
 * unquotes `'…'` labels (with `''` escapes), ignores `:length` and skips `[…]` comments.
 * Uses an explicit stack, so deep trees cannot overflow the call stack.
 */
export function parseNewick(text) {
  const s = String(text);
  const n = s.length;
  let i = 0;
  const skip = () => {
    for (;;) {
      while (i < n && isSpace(s[i])) i++;
      if (s[i] !== '[') return;
      const end = s.indexOf(']', i + 1);
      if (end < 0) throw new NewickError(i, 'commento non chiuso');
      i = end + 1;
    }
  };
  const readLabel = () => {
    skip();
    let out = '';
    if (s[i] === "'") {
      const start = i;
      i++;
      for (;;) {
        if (i >= n) throw new NewickError(start, 'etichetta tra apici non chiusa');
        if (s[i] === "'") {
          if (s[i + 1] === "'") {
            out += "'";
            i += 2;
            continue;
          }
          i++;
          break;
        }
        out += s[i++];
      }
      return out;
    }
    while (i < n && !STOP.has(s[i])) out += s[i++];
    return out.trim();
  };
  const readLength = () => {
    skip();
    if (s[i] !== ':') return;
    i++;
    while (i < n && !STOP.has(s[i]) && !isSpace(s[i])) i++;
    skip();
  };

  const root = makeNode();
  let node = root;
  const stack = [];
  let expectNode = true;
  for (;;) {
    skip();
    if (expectNode && s[i] === '(') {
      stack.push(node);
      const child = makeNode();
      node.children.push(child);
      node = child;
      i++;
      continue;
    }
    if (!expectNode && s[i] === '(') throw new NewickError(i, 'parentesi aperta inattesa');
    node.label = readLabel();
    readLength();
    const c = s[i];
    if (c === ',') {
      if (!stack.length) throw new NewickError(i, 'virgola fuori da un gruppo');
      const sibling = makeNode();
      stack[stack.length - 1].children.push(sibling);
      node = sibling;
      expectNode = true;
      i++;
      continue;
    }
    if (c === ')') {
      if (!stack.length) throw new NewickError(i, 'parentesi chiusa senza apertura');
      node = stack.pop();
      expectNode = false;
      i++;
      continue;
    }
    if (stack.length) throw new NewickError(i, 'parentesi non bilanciate');
    if (c === ';') i++;
    skip();
    if (i < n) throw new NewickError(i, 'dati dopo la fine dell’albero');
    return root;
  }
}

/** Pre-order list of the nodes below `root` (root first, children in order). */
export function preorderOf(root) {
  const out = [];
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    out.push(node);
    for (let k = node.children.length - 1; k >= 0; k--) stack.push(node.children[k]);
  }
  return out;
}

/**
 * Indexes a parsed tree: parent links, depth, pre/post order, labels, O(1) ancestry and LCA.
 * `isAncestor(a, d)` is true when `a` is an ancestor of `d` or `d` itself.
 */
export function indexTree(root) {
  const preorder = preorderOf(root);
  const parent = new Map([[root, null]]);
  const depth = new Map([[root, 0]]);
  const enter = new Map();
  const exit = new Map();
  const byLabel = new Map();
  preorder.forEach((node, index) => {
    enter.set(node, index);
    if (node.label && !byLabel.has(node.label)) byLabel.set(node.label, node);
    for (const child of node.children) {
      parent.set(child, node);
      depth.set(child, depth.get(node) + 1);
    }
  });
  const postorder = [];
  for (let k = preorder.length - 1; k >= 0; k--) {
    const node = preorder[k];
    let last = enter.get(node);
    for (const child of node.children) last = Math.max(last, exit.get(child));
    exit.set(node, last);
  }
  // Post-order: children before parents, children in order.
  const visit = [[root, 0]];
  while (visit.length) {
    const top = visit[visit.length - 1];
    const [node, k] = top;
    if (k < node.children.length) {
      top[1]++;
      visit.push([node.children[k], 0]);
    } else {
      visit.pop();
      postorder.push(node);
    }
  }
  const isAncestor = (a, d) => enter.get(a) <= enter.get(d) && exit.get(d) <= exit.get(a);
  const lca = (a, b) => {
    let x = a;
    let y = b;
    while (depth.get(x) > depth.get(y)) x = parent.get(x);
    while (depth.get(y) > depth.get(x)) y = parent.get(y);
    while (x !== y) {
      x = parent.get(x);
      y = parent.get(y);
    }
    return x;
  };
  return { root, nodes: preorder, byLabel, parent, depth, preorder, postorder, isAncestor, lca };
}

const needsQuote = (label) => /[\s,():;[\]']/.test(label);
const quote = (label) => (needsQuote(label) ? `'${label.replaceAll("'", "''")}'` : label);

/** Serializes a `{label, children}` tree to newick (iteratively). */
export function toNewick(root) {
  const parts = [];
  const stack = [[root, 0]];
  while (stack.length) {
    const top = stack[stack.length - 1];
    const [node, k] = top;
    if (!node.children.length) {
      parts.push(quote(node.label));
      stack.pop();
      continue;
    }
    if (k === 0) parts.push('(');
    else if (k < node.children.length) parts.push(',');
    if (k < node.children.length) {
      top[1]++;
      stack.push([node.children[k], 0]);
    } else {
      parts.push(`)${quote(node.label)}`);
      stack.pop();
    }
  }
  return `${parts.join('')};`;
}
