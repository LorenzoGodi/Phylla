import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { BranchSupportFile, Junction } from '../../src/branchSupport';
import { LARIX_KAEMPFERI, recordedScienceResponse } from '../../src/test/fixtures/science';

// The verification the app bundles, read as data: Node imports JSON only with an attribute.
const BRANCH_SUPPORT = JSON.parse(
  readFileSync(new URL('../../src/data/branch-support.json', import.meta.url), 'utf8')
) as BranchSupportFile;
const SEED = JSON.parse(readFileSync(new URL('../../src/data/seed.json', import.meta.url), 'utf8')) as {
  nodes: Array<{ id: string; canonicalName: string | null }>;
  placements: Array<{ id: string; childId: string; status: string }>;
};

/** The id of the seed's active placement into the taxon `name`: the id of the edge that draws its arm. */
function seedPlacementInto(name: string): string {
  const node = SEED.nodes.find((candidate) => candidate.canonicalName === name)!;
  return SEED.placements.find((placement) => placement.childId === node.id && placement.status === 'active')!.id;
}

async function waitForPoster(page: import('@playwright/test').Page) {
  await expect(page.locator('.tree-canvas--poster')).toBeVisible();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node').count(), { timeout: 20_000 }).toBeGreaterThan(200);
}

async function openSearch(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Cerca', exact: true }).click();
  await expect(page.locator('#search-drawer')).toBeVisible();
}

/** A taxon name as a literal inside a RegExp. */
function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function viewportTransform(page: import('@playwright/test').Page) {
  return page.locator('.react-flow__viewport').evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { x: matrix.m41, y: matrix.m42, zoom: matrix.m11 };
  });
}

/** Whether a card lies wholly in the part of the canvas that the inspector and the bottom chrome leave visible. */
async function inSafeArea(page: import('@playwright/test').Page, card: import('@playwright/test').Locator) {
  const [canvas, box] = await Promise.all([page.locator('.tree-canvas').boundingBox(), card.boundingBox()]);
  return Boolean(
    canvas &&
    box &&
    box.x >= canvas.x &&
    box.y >= canvas.y &&
    box.x + box.width <= canvas.x + canvas.width - 364 &&
    box.y + box.height <= canvas.y + canvas.height - 56
  );
}

/** Names of the collapsed branches saved in IndexedDB, as a reload would read them. */
async function savedCollapsedNames(page: import('@playwright/test').Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('phylla');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve) => {
        request.onsuccess = () => resolve(request.result);
      });
    const transaction = database.transaction(['layoutStates', 'nodes'], 'readonly');
    const poster = await read<{ collapsedIds: string[] }>(transaction.objectStore('layoutStates').get('poster'));
    const nodes = await Promise.all(
      poster.collapsedIds.map((id) => read<{ canonicalName: string }>(transaction.objectStore('nodes').get(id)))
    );
    database.close();
    return nodes.map((node) => node.canonicalName).sort();
  });
}

/** Turns the active placements of the named taxa into local overrides in IndexedDB, for a reload to draw. */
async function markLocalOverrides(page: import('@playwright/test').Page, names: string[]) {
  await page.evaluate(async (names) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('phylla');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(['nodes', 'placements'], 'readwrite');
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve) => {
        request.onsuccess = () => resolve(request.result);
      });
    for (const name of names) {
      const node = await read<{ id: string }>(transaction.objectStore('nodes').index('canonicalName').get(name));
      const placement = await read<Record<string, unknown>>(
        transaction.objectStore('placements').index('[childId+status]').get([node.id, 'active'])
      );
      transaction.objectStore('placements').put({ ...placement, status: 'local_override' });
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  }, names);
}

/**
 * Names of the cards whose title is cut short. It compares the laid-out text with
 * the title box, without tolerance, so a sub-pixel ellipsis counts too.
 */
async function truncatedTitles(cards: import('@playwright/test').Locator) {
  return cards.evaluateAll((elements) =>
    elements
      .filter((card) => {
        const title = card.querySelector('h3');
        if (!title) return false;
        const text = document.createRange();
        text.selectNodeContents(title);
        return text.getBoundingClientRect().width > title.getBoundingClientRect().width;
      })
      .map((card) => card.getAttribute('aria-label'))
  );
}

test('Poster-only, card manuali, filigrane e minimappa', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Phylla', exact: true })).toBeVisible();
  await waitForPoster(page);

  await expect(page.locator('.brand__mark, .network-state')).toHaveCount(0);
  await expect(page.getByRole('status', { name: /Online|Offline/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Panoramica|Focus|Poster/ })).toHaveCount(0);
  await expect(page.locator('.react-flow__background')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compatti', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.taxon-node--compact')).toHaveCount(await page.locator('.taxon-node').count());
  await expect(
    page.locator('.taxon-node--compact p, .taxon-node__rank, .taxon-node--compact .status-review')
  ).toHaveCount(0);

  const compactRoot = page.locator('article.taxon-node--compact[aria-label="Eukaryota"]');
  await expect(compactRoot).toHaveCSS('width', '148px');
  await expect(compactRoot).toHaveCSS('height', '36px');

  for (const rank of ['classe', 'ordine', 'famiglia', 'sottofamiglia', 'tribù', 'sottotribù', 'genere']) {
    await expect(page.locator(`.rank-band[data-rank-watermark="${rank}"]`).first()).toBeVisible();
  }
  for (const hiddenRank of [
    'dominio · clade',
    'dominio',
    'clade',
    'sottogenere',
    'specie',
    'sottospecie',
    'cultivar'
  ]) {
    await expect(page.locator(`.rank-band[data-rank-watermark="${hiddenRank}"]`)).toHaveCount(0);
  }
  await expect(page.locator('.rank-band')).toHaveCount(7);
  const distinctWidths = await page
    .locator('.taxon-node--compact')
    .evaluateAll((cards) => new Set(cards.map((card) => card.getAttribute('data-card-width'))).size);
  expect(distinctWidths).toBeGreaterThan(2);
  expect(await truncatedTitles(page.locator('.taxon-node--compact'))).toEqual([]);
  // The collapse chevron sits on the axis the title and the branches share.
  const chevronOffsets = await page.locator('.taxon-node--compact').evaluateAll((cards) => {
    const viewport = document.querySelector('.react-flow__viewport')!;
    const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).m11;
    const middle = (element: Element) => {
      const box = element.getBoundingClientRect();
      return box.top + box.height / 2;
    };
    return cards.flatMap((card) => {
      const chevron = card.querySelector('.node-collapse svg');
      const title = card.querySelector('h3')!;
      // In world px, whatever the zoom.
      return chevron ? [(middle(chevron) - middle(card)) / zoom, (middle(title) - middle(card)) / zoom] : [];
    });
  });
  expect(chevronOffsets.length).toBeGreaterThan(200);
  expect(Math.max(...chevronOffsets.map(Math.abs))).toBeLessThan(0.1);
  for (const rank of ['classe', 'ordine', 'famiglia', 'sottofamiglia', 'tribù', 'sottotribù', 'genere', 'specie']) {
    const widths = await page
      .locator(`.taxon-node--compact[data-rank="${rank}"]`)
      .evaluateAll((cards) => [...new Set(cards.map((card) => card.getAttribute('data-card-width')))]);
    expect(widths, rank).toHaveLength(1);
  }
  await expect.poll(() => page.locator('.rank-band__watermark').count()).toBeGreaterThan(20);
  const watermarkStyle = await page
    .locator('.rank-band__watermark')
    .first()
    .evaluate((element) => {
      const style = getComputedStyle(element);
      return { writingMode: style.writingMode, opacity: Number(style.opacity), fontSize: style.fontSize };
    });
  expect(watermarkStyle.writingMode).toBe('vertical-rl');
  expect(watermarkStyle.opacity).toBeLessThanOrEqual(0.08);
  expect(watermarkStyle.fontSize).toBe('44px');

  await expect(page.locator('.react-flow__minimap')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mappa', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mappa', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.react-flow__minimap')).toBeVisible();
  // The minimap draws the cards only (no rank-band bars, no junctions), in the theme's colour.
  const minimap = () =>
    page.locator('.react-flow__minimap').evaluate((map) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--minimap-node)';
      document.body.append(probe);
      const token = getComputedStyle(probe).color;
      probe.remove();
      const drawn = [...map.querySelectorAll('.react-flow__minimap-node')];
      return {
        cards: drawn.filter((rect) => rect.classList.contains('minimap-node--taxon')).length,
        others: drawn.filter((rect) => !rect.classList.contains('minimap-node--taxon')).length,
        fills: [...new Set(drawn.map((rect) => getComputedStyle(rect).fill))],
        token
      };
    });
  const lightMap = await minimap();
  expect(lightMap).toMatchObject({ others: 0, fills: [lightMap.token] });
  expect(lightMap.cards).toBeGreaterThan(200);
  await page.emulateMedia({ colorScheme: 'dark' });
  const darkMap = await minimap();
  expect(darkMap.token).not.toBe(lightMap.token);
  expect(darkMap).toMatchObject({ others: 0, fills: [darkMap.token] });
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Dettagliati', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node--detailed').count(), { timeout: 20_000 }).toBeGreaterThan(200);
  const detailedRoot = page.locator('article.taxon-node--detailed[aria-label="Eukaryota"]');
  await expect(detailedRoot).toHaveCSS('width', '244px');
  await expect(detailedRoot).toHaveCSS('height', '164px');
  await expect(page.locator('.taxon-node__rank')).toHaveCount(0);
  await expect.poll(() => page.locator('.taxon-node__detailed-header').count()).toBeGreaterThan(200);
  await expect(page.locator('.taxon-node__specimen-count')).toHaveCount(0);
  await expect.poll(() => page.locator('.taxon-node__common').count()).toBeGreaterThan(0);
  await expect.poll(() => page.locator('.taxon-node__info').count()).toBeGreaterThan(0);
  await expect.poll(() => page.locator('.taxon-node__actions').count()).toBeGreaterThan(0);
  await expect(page.locator('article[aria-label="Larix decidua"] .taxon-node__common')).toHaveText('Larice comune');
  await expect(page.locator('article[aria-label="Ginkgo biloba"] .taxon-node__common')).toHaveText('Ginco');
  await expect(page.locator('article[aria-label="Ginkgo biloba"] .taxon-node__info')).toContainText(
    'Unica specie vivente del suo gruppo'
  );
  await expect(page.locator('article[aria-label="Ginkgo biloba"] .taxon-node__actions')).toHaveCount(0);
  await expect(page.locator('article[aria-label="Viridiplantae"] .taxon-node__info')).toContainText('Piante verdi');
  await expect(page.locator('article[aria-label="Viridiplantae"] .taxon-node__actions')).toBeVisible();
  expect(await truncatedTitles(page.locator('.taxon-node--detailed'))).toEqual([]);

  await page.reload();
  await waitForPoster(page);
  await expect(page.getByRole('button', { name: 'Dettagliati', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('tratteggia i bracci delle relazioni incerte senza tratteggiare il tronco entrante', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  await expect(page.locator('.cladogram-legend')).toHaveText(/Relazione o posizione incerta: gli studi non concordano/);
  // One key per encoding the canvas draws: the seed has no local override, no
  // filter and nothing collapsed, and from afar no coverage mark is drawn. There,
  // where dashes cannot be read, the keys step back but the text stays legible.
  const legend = page.getByRole('list', { name: 'Legenda del cladogramma' });
  await expect(legend.getByRole('listitem')).toHaveText([
    'Relazione sostenuta o data dalla classificazione',
    'Relazione o posizione incerta: gli studi non concordano o l’albero di sintesi di Open Tree la disegna diversamente',
    'Ordine di divergenza non noto'
  ]);
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  const dashedKey = legend.locator('.cladogram-legend__dashed .cladogram-legend__swatch');
  for (const swatch of await legend.locator('.cladogram-legend__swatch').all()) {
    await expect(swatch).toHaveCSS('opacity', '0.55');
    await expect(swatch).toHaveAttribute('aria-hidden', 'true');
  }
  await expect(legend).toHaveCSS('opacity', '1');
  const dashedArms = page.locator('g[data-stroke="dashed"]');
  // An arm into a taxon whose placement Open Tree disputes is dashed whatever its fork.
  const solidArms = page.locator('g[data-stroke="solid"]:not([data-placement])');
  const uncertainArms = page.locator('g[data-placement="uncertain"]');
  await expect.poll(() => uncertainArms.count()).toBe(Object.keys(BRANCH_SUPPORT.uncertainPlacements).length);
  await expect.poll(() => dashedArms.count()).toBeGreaterThan(0);
  await expect.poll(() => solidArms.count()).toBeGreaterThan(0);

  for (const arms of [dashedArms, uncertainArms]) {
    expect(
      await arms.evaluateAll((groups) =>
        groups.every((group) => {
          const path = group.querySelector<SVGPathElement>('.react-flow__edge-path');
          return Boolean(path?.style.strokeDasharray);
        })
      )
    ).toBe(true);
  }
  expect(
    await solidArms.evaluateAll((groups) =>
      groups.every((group) => {
        const path = group.querySelector<SVGPathElement>('.react-flow__edge-path');
        return !path?.style.strokeDasharray;
      })
    )
  ).toBe(true);

  // A trunk, or the branch to a lone child, leaves no junction: it is dashed only
  // into a taxon whose placement Open Tree disputes.
  const incomingTrunks = page.locator('.react-flow__edge').filter({
    has: page.locator('g:not([data-stroke], [data-placement]) .react-flow__edge-path')
  });
  await expect.poll(() => incomingTrunks.count()).toBeGreaterThan(0);
  expect(
    await incomingTrunks
      .locator('.react-flow__edge-path')
      .evaluateAll((paths) => paths.every((path) => !(path as SVGPathElement).style.strokeDasharray))
  ).toBe(true);

  // The key draws what it explains: a dashed arm's width, caps, colour and
  // rhythm. A branch's width is read at zoom 1 (see edgeScaleFor), and its dash
  // is fitted to its length, so only the ratio of dash to gap is compared.
  const strokeOf = (element: Element) => {
    const style = getComputedStyle(element);
    const layer = element.closest('.react-flow__edges');
    const scale = layer ? parseFloat(getComputedStyle(layer).getPropertyValue('--edge-k')) : 1;
    const dash = style.strokeDasharray.split(/[ ,]+/).map(parseFloat);
    // A branch draws half a dash at each end of a period (see branchDasharray).
    const [on, off] = dash.length === 4 ? [dash[0] + dash[2], dash[1]] : dash;
    return {
      ratio: +(on / off).toFixed(3),
      width: +(parseFloat(style.strokeWidth) / scale).toFixed(3),
      cap: style.strokeLinecap,
      colour: style.stroke
    };
  };
  const swatch = await dashedKey.locator('line').evaluate(strokeOf);
  // Near a dashed fork (Poales with Commelinales and Zingiberales, contested by four
  // studies against three), with nothing selected, so the branches show their own colour.
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Poales');
  await page.getByRole('button', { name: /^Poales ordine/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-focus');
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'near');
  await expect(dashedKey).toHaveCSS('opacity', '1');
  // Near, the coverage marks are drawn, and keyed.
  await expect(legend.getByRole('listitem')).toHaveText([
    'Relazione sostenuta o data dalla classificazione',
    /^Relazione o posizione incerta: /,
    'Ordine di divergenza non noto',
    'Altri membri del gruppo non nel poster'
  ]);
  await expect.poll(() => dashedArms.first().locator('.react-flow__edge-path').evaluate(strokeOf)).toEqual(swatch);
  expect(swatch).toMatchObject({ ratio: +(3.5 / 5.5).toFixed(3), width: 1.5 });
  // The solid key is a solid arm's stroke; the rake and coverage keys draw with it too.
  const solidKey = await legend.locator('.cladogram-legend__solid line').evaluate(strokeOf);
  await expect.poll(() => solidArms.first().locator('.react-flow__edge-path').evaluate(strokeOf)).toEqual(solidKey);
  for (const key of ['rake', 'coverage']) {
    expect(await legend.locator(`.cladogram-legend__${key} path`).evaluate(strokeOf), key).toMatchObject({
      width: 1.5,
      cap: 'round',
      colour: solidKey.colour
    });
  }
  // The coverage key's dots are the marks' own: their colour, radius and pitch at zoom 1.
  const dots = await legend.locator('.cladogram-legend__coverage circle').evaluateAll((circles) =>
    circles.map((circle) => ({
      fill: getComputedStyle(circle).fill,
      r: (circle as SVGCircleElement).r.baseVal.value,
      cy: (circle as SVGCircleElement).cy.baseVal.value
    }))
  );
  // The marks' colour token (none of them may be in view here).
  const markFill = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--canvas-coverage)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(dots.map((dot) => dot.fill)).toEqual([markFill, markFill, markFill]);
  for (const dot of dots) expect(dot.r).toBeCloseTo(1.1, 5);
  expect(dots[1].cy - dots[0].cy).toBeCloseTo(3.5, 5);
});

test('i rami tengono il loro peso a ogni zoom e i tratteggi finiscono su un trattino', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // The plain branches' width on screen (computed width × zoom), and the dashed
  // arms whose pattern is out of phase: an arm must start on half a dash, which
  // its sibling arm completes at the fork, and hold a whole number of periods, so
  // that it ends on half a dash at the card too. An arm that shares a rake's bar
  // with a longer dashed arm on the same side of the junction (shared) repeats
  // that arm's ink down the bar as far as its T, so their dashes coincide there,
  // and from the T holds whole periods of its own: it too starts on half a dash
  // there and ends on half a dash at the card.
  const branches = () =>
    page.evaluate(() => {
      const viewport = document.querySelector('.react-flow__viewport')!;
      const zoom = new DOMMatrixReadOnly(getComputedStyle(viewport).transform).m11;
      const canvas = document.querySelector<HTMLElement>('.tree-canvas')!;
      const probe = document.createElement('span');
      probe.style.color = 'var(--canvas-edge-far)';
      canvas.append(probe);
      const far = getComputedStyle(probe).color;
      probe.remove();
      const paths = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')];
      const plain = paths.filter((path) => !path.closest('.is-lineage, .cladogram-edge--override'));
      const dashed = paths.filter((path) => path.style.strokeDasharray);
      // Where a path starts, and how far down or up it ends: arms leave a junction from one point.
      const run = (path: SVGPathElement) => {
        const [x, y, ...rest] = (path.getAttribute('d') ?? '').match(/-?[\d.]+(?:e[-+]?\d+)?/gi)!.map(Number);
        return {
          side: `${x.toFixed(2)},${y.toFixed(2)},${Math.sign(Math.round(rest.at(-1)! - y))}`,
          drop: rest.at(-1)! - y
        };
      };
      const outermost = new Map<string, SVGPathElement>();
      for (const path of dashed) {
        const { side, drop } = run(path);
        const longest = outermost.get(side);
        if (!side.endsWith(',0') && (!longest || Math.abs(drop) > Math.abs(run(longest).drop))) {
          outermost.set(side, path);
        }
      }
      const dashOf = (path: SVGPathElement) => getComputedStyle(path).strokeDasharray.split(/[ ,]+/).map(parseFloat);
      // A path's length from its own corners (M, L and Q only): WebKit's
      // getTotalLength misreads a rounded corner by up to half a px far from the origin.
      const lengthOf = (path: SVGPathElement) => {
        const tokens = (path.getAttribute('d') ?? '').match(/[MLQ]|-?[\d.]+(?:e[-+]?\d+)?/gi)!;
        let length = 0;
        let [x, y] = [0, 0];
        for (let index = 0; index < tokens.length;) {
          const command = tokens[index];
          const values = tokens.slice(index + 1, index + (command === 'Q' ? 5 : 3)).map(Number);
          index += command === 'Q' ? 5 : 3;
          if (command === 'L') length += Math.hypot(values[0] - x, values[1] - y);
          if (command === 'Q') {
            for (let step = 1, [px, py] = [x, y]; step <= 256; step += 1) {
              const t = step / 256;
              const qx = (1 - t) ** 2 * x + 2 * (1 - t) * t * values[0] + t * t * values[2];
              const qy = (1 - t) ** 2 * y + 2 * (1 - t) * t * values[1] + t * t * values[3];
              length += Math.hypot(qx - px, qy - py);
              [px, py] = [qx, qy];
            }
          }
          [x, y] = values.slice(-2);
        }
        return length;
      };
      // The stretches a path's dashes ink, from its start, touching ones merged.
      const inkOf = (path: SVGPathElement, upTo = lengthOf(path)) => {
        const dash = dashOf(path);
        const ink: Array<[number, number]> = [];
        for (let at = 0, index = 0; at < upTo && index < 100_000; index += 1) {
          const step = dash[index % dash.length];
          const end = Math.min(upTo, at + step);
          if (index % 2 === 0 && step > 0) {
            const last = ink.at(-1);
            if (last && at - last[1] < 1e-3) last[1] = end;
            else ink.push([at, end]);
          }
          at += step;
        }
        return ink;
      };
      const close = (a: number, b: number) => Math.abs(a - b) < 0.01;
      let shared = 0;
      const outOfPhase = dashed.filter((path) => {
        const style = getComputedStyle(path);
        if (parseFloat(style.strokeDashoffset) !== 0) return true;
        const length = lengthOf(path);
        const ink = inkOf(path);
        // Every dashed arm starts and ends on ink, at its fork and at its card.
        if (!ink.length || ink[0][0] !== 0 || !close(ink.at(-1)![1], length)) return true;
        const bar = outermost.get(run(path).side) ?? path;
        if (bar === path) {
          const [head, gap, tail, joint] = dashOf(path);
          const periods = length / (head + gap + tail + joint);
          return !(
            head > 0 &&
            Math.abs(tail - head) < 1e-3 &&
            joint === 0 &&
            periods > 0.99 &&
            Math.abs(periods - Math.round(periods)) < 0.01
          );
        }
        shared += 1;
        // Down the bar, dashes centred where the longer arm's are: on the ends of its
        // periods, whatever the width (a selection's path widens its own dashes).
        // At the T, ink again.
        const drop = Math.abs(run(path).drop);
        const period = dashOf(bar)
          .slice(0, 4)
          .reduce((sum, step) => sum + step, 0);
        const centres = (stretches: Array<[number, number]>) =>
          stretches
            .filter(([start, end]) => start > 0.01 && (start + end) / 2 < drop - period / 2)
            .map(([start, end]) => (start + end) / 2);
        const own = centres(ink);
        const outer = centres(inkOf(bar));
        const sameBar = own.length === outer.length && own.every((centre, index) => close(centre, outer[index]));
        return !sameBar || !ink.some(([start, end]) => start <= drop + 0.01 && end > drop + 0.01);
      });
      return {
        lod: canvas.dataset.lod,
        far,
        strokes: [...new Set(plain.map((path) => getComputedStyle(path).stroke))],
        widths: [...new Set(plain.map((path) => +(parseFloat(getComputedStyle(path).strokeWidth) * zoom).toFixed(2)))],
        worldWidths: [...new Set(plain.map((path) => +parseFloat(getComputedStyle(path).strokeWidth).toFixed(2)))],
        dashed: dashed.length,
        shared,
        outOfPhase: outOfPhase.length
      };
    });

  // The landing fit: the plain branches are a fine line of about 1 px, in a far
  // colour that reads at 3:1, and every dashed arm is in phase.
  const fit = await branches();
  expect(fit).toMatchObject({ lod: 'far', strokes: [fit.far], outOfPhase: 0 });
  expect(fit.far).toBe('rgb(114, 124, 117)');
  // The fit draws every arm of every dashed junction, and the arm into every taxon
  // whose placement Open Tree disputes, wherever it hangs.
  const dashedJunctions = Object.values(BRANCH_SUPPORT.parents)
    .flatMap((plan) => planJunctions(plan.root))
    .filter((junction) => junction.stroke === 'dashed');
  const dashedArmIds = new Set(
    dashedJunctions.flatMap((junction) => junction.arms.flatMap((arm) => ('childId' in arm ? [arm.childId] : [])))
  );
  expect(fit.dashed).toBe(
    dashedJunctions.reduce((arms, junction) => arms + junction.arms.length, 0) +
      Object.keys(BRANCH_SUPPORT.uncertainPlacements).filter((id) => !dashedArmIds.has(id)).length
  );
  // The inner arms of the dashed rake of #0357, Bruniales and Paracryphiales, share its bar's dashes.
  expect(fit.shared).toBeGreaterThan(0);
  expect(fit.widths).toHaveLength(1);
  expect(fit.widths[0]).toBeGreaterThan(0.75);
  expect(fit.widths[0]).toBeLessThan(1.25);

  // Close up, the weight grows as the square root of the zoom: 1.5 px at zoom 1.
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinopsida');
  await page.getByRole('button', { name: /^Pinopsida classe/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  const near = await branches();
  expect(near).toMatchObject({ lod: 'near', outOfPhase: 0 });
  expect(near.widths).toHaveLength(1);
  expect(Math.abs(near.widths[0] / (1.5 * Math.sqrt(1.35)) - 1)).toBeLessThan(0.1);

  // The detailed overview fits so far out that the weight stops at a floor in
  // world px, where the closest lanes stay apart; the dashes stay in phase.
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node--detailed').count(), { timeout: 20_000 }).toBeGreaterThan(200);
  await page.keyboard.press('f');
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeLessThan(0.05);
  await expect.poll(branches).toMatchObject({ lod: 'far', worldWidths: [12], outOfPhase: 0 });

  // Close up on the dashed rake of #0357, through one of its inner arms: the
  // selection's path widens the stroke, and the inner arms still reach their cards on ink.
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Bruniales');
  await page.getByRole('button', { name: /^Bruniales ordine/ }).click();
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'near');
  const rake = await branches();
  expect(rake).toMatchObject({ outOfPhase: 0 });
  expect(rake.shared).toBeGreaterThan(0);
});

test('la legenda resta visibile con i colori forzati', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Solo Chromium emula forced-colors');
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // Every key's ink, strokes and dots alike, in the text colour, near where the
  // coverage marks and their key are drawn.
  const legend = page.getByRole('list', { name: 'Legenda del cladogramma' });
  await expect(legend.getByRole('listitem')).toHaveCount(3);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Rosales');
  await page.getByRole('button', { name: /^Rosales ordine/ }).click();
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'near');
  await expect(legend.getByRole('listitem')).toHaveCount(4);
  const { inks, canvasText, widths, dots } = await legend.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'CanvasText';
    document.body.append(probe);
    const canvasText = getComputedStyle(probe).color;
    probe.remove();
    const strokes = [...element.querySelectorAll('.cladogram-legend__stroke :is(line, path)')];
    const dots = [...element.querySelectorAll('.cladogram-legend__dots circle')];
    return {
      inks: [
        ...new Set([
          ...strokes.map((ink) => getComputedStyle(ink).stroke),
          ...dots.map((ink) => getComputedStyle(ink).fill)
        ])
      ],
      canvasText,
      widths: strokes.map((ink) => ink.getBoundingClientRect().width),
      dots: dots.length
    };
  });
  expect(inks).toEqual([canvasText]);
  expect(dots).toBe(3);
  expect(Math.min(...widths)).toBeGreaterThan(10);
});

test('con i colori forzati rami, percorso e selezione usano la tavolozza di sistema', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Solo Chromium emula forced-colors');
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  // A local override off the path selected below.
  await markLocalOverrides(page, ['Cupressales']);
  await page.reload();
  await waitForPoster(page);

  const colours = () =>
    page.evaluate(() => {
      // A colour as the page computes it. The probe opts out of forced colours, or
      // the browser would repaint a mix; system colours survive either way.
      const resolve = (value: string) => {
        const probe = document.createElement('span');
        probe.style.forcedColorAdjust = 'none';
        probe.style.backgroundColor = value;
        document.body.append(probe);
        const color = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return color;
      };
      const pathStyle = (edge: Element) => getComputedStyle(edge.querySelector('.react-flow__edge-path')!);
      // A branch's width at zoom 1: the zoom band's factor (see edgeScaleFor) taken out.
      const scale = parseFloat(
        getComputedStyle(document.querySelector('.react-flow__edges')!).getPropertyValue('--edge-k')
      );
      const designWidth = (edge: Element) => +(parseFloat(pathStyle(edge).strokeWidth) / scale).toFixed(2);
      const edges = [...document.querySelectorAll('.react-flow__edge')];
      const kind = (edge: Element) =>
        edge.classList.contains('is-lineage')
          ? 'lineage'
          : edge.classList.contains('cladogram-edge--override')
            ? 'override'
            : 'plain';
      const summary = (name: string) => {
        const list = edges.filter((edge) => kind(edge) === name);
        return {
          strokes: [...new Set(list.map((edge) => pathStyle(edge).stroke))],
          widths: [...new Set(list.map(designWidth))]
        };
      };
      const card = (selector: string) => {
        const element = document.querySelector(`${selector} .taxon-node`);
        if (!element) return null;
        const style = getComputedStyle(element);
        return {
          border: style.borderTopColor,
          stripe: style.borderLeftColor,
          outline: `${style.outlineStyle} ${style.outlineColor}`,
          tile: getComputedStyle(element, '::after').backgroundColor
        };
      };
      // The override's legend key, and whether its round caps stay inside the key's box.
      const key = document.querySelector<SVGLineElement>('.cladogram-legend__override .cladogram-legend__swatch line');
      const legend = key && {
        stroke: getComputedStyle(key).stroke,
        width: getComputedStyle(key).strokeWidth,
        capsInside: (() => {
          const cap = parseFloat(getComputedStyle(key).strokeWidth) / 2 - 0.01;
          return key.x1.baseVal.value >= cap && key.x2.baseVal.value <= key.ownerSVGElement!.width.baseVal.value - cap;
        })()
      };
      const target = document.querySelector('.lineage-list li.is-target');
      const rung = document.querySelector('.lineage-list li:not(.is-target)');
      return {
        system: {
          canvas: resolve('Canvas'),
          text: resolve('CanvasText'),
          highlight: resolve('Highlight'),
          gray: resolve('GrayText'),
          dimmed: resolve('color-mix(in srgb, CanvasText 50%, Canvas)'),
          tile: resolve('color-mix(in srgb, CanvasText 45%, Canvas)'),
          dimmedTile: resolve('color-mix(in srgb, CanvasText 25%, Canvas)')
        },
        // Highlight made opaque, for the path's strokes (see canvas.css). It stays out
        // of the distinct set above: a palette with an opaque Highlight gives the same.
        pathStroke: resolve('rgb(from Highlight r g b / 1)'),
        // The selected compact tile, deeper than the path's.
        focusedTile: resolve('color-mix(in srgb, rgb(from Highlight r g b / 1) 55%, CanvasText)'),
        lod: document.querySelector<HTMLElement>('.tree-canvas')!.dataset.lod,
        settling: edges.filter((edge) => edge.querySelector('.react-flow__edge-path')!.getAnimations().length).length,
        lineage: summary('lineage'),
        override: summary('override'),
        plain: summary('plain'),
        legend,
        veil: getComputedStyle(document.querySelector('.canvas-veil')!).backgroundColor,
        focused: card('.react-flow__node.is-focused'),
        pathCard: card('.react-flow__node.is-lineage'),
        plainCard: card('.react-flow__node-phylla:not(.is-lineage, .is-focused)'),
        band: (() => {
          const style = getComputedStyle(document.querySelector('.rank-band')!);
          return `${style.outlineStyle} ${style.outlineColor}`;
        })(),
        rail: rung && getComputedStyle(rung, '::before').backgroundColor,
        target: target && `${getComputedStyle(target).outlineStyle} ${getComputedStyle(target).outlineColor}`
      };
    });

  // The browser keeps the branches' own strokes: they take the text colour, even
  // from afar, where the plain ones are finer, and an override is heavier instead
  // of amber, in its legend key too.
  // The rank columns, all painted as the canvas, get a frame; the relayout veil,
  // whose gradient the browser drops, is painted as the canvas.
  const { system, pathStroke, focusedTile } = await colours();
  expect(new Set(Object.values(system)).size).toBe(Object.keys(system).length);
  await expect.poll(colours).toMatchObject({
    lod: 'far',
    settling: 0,
    lineage: { strokes: [] },
    plain: { strokes: [system.text], widths: [1] },
    override: { strokes: [system.text], widths: [2.6] },
    legend: { stroke: system.text, width: '2.6px', capsInside: true },
    band: `solid ${system.gray}`,
    veil: system.canvas,
    // Painted as the canvas, the root's chain of one-child tiles would read as a dashed branch.
    plainCard: { tile: system.tile }
  });

  // A selection: its path in Highlight and heavier, the rest thinner and half-way
  // to the canvas, the selected card ringed and the path's cards bordered in Highlight.
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix decidua');
  await page.getByRole('button', { name: /^Larix decidua specie/ }).click();
  await expect(page.locator('.inspector').getByRole('heading', { name: 'Larix decidua', exact: true })).toBeVisible();
  await expect.poll(colours).toMatchObject({
    lod: 'near',
    settling: 0,
    lineage: { strokes: [pathStroke], widths: [3] },
    plain: { strokes: [system.dimmed], widths: [1] },
    focused: { border: system.highlight, outline: `solid ${system.highlight}` },
    pathCard: { border: system.highlight, stripe: system.highlight },
    plainCard: { border: system.text, outline: expect.stringMatching(/^none /) },
    // The Inspector's path keeps its rail dots and marks where it ends.
    rail: system.text,
    target: `solid ${system.highlight}`
  });

  // From afar the tiles carry the selection instead of all turning into the canvas;
  // the plain ones step back with the rest of the tree, still tiles.
  // A dimmed override stays heavier than the other dimmed branches.
  await page.keyboard.press('f');
  await expect.poll(colours).toMatchObject({
    lod: 'far',
    settling: 0,
    lineage: { strokes: [pathStroke] },
    plain: { strokes: [system.dimmed], widths: [1] },
    override: { strokes: [system.dimmed], widths: [1.8] },
    // Compact tiles are as thin as the branches: the path's take its stroke, so it reads as one line, never as a
    // dash, which means an uncertain branch; the selected one at its end is deeper.
    focused: { tile: focusedTile },
    pathCard: { tile: pathStroke },
    plainCard: { tile: system.dimmedTile }
  });
  expect(focusedTile).not.toBe(pathStroke);

  // The path's tiles clearly outweigh the rest, as painted (a plain card is dimmed too), in light and dark palettes.
  const tileContrasts = () =>
    page.evaluate(() => {
      const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const rgb = (color: string) => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
      };
      const luminance = (channels: number[]) =>
        channels
          .map((channel) => channel / 255)
          .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
          .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
      const probe = document.createElement('span');
      probe.style.forcedColorAdjust = 'none';
      probe.style.backgroundColor = 'Canvas';
      document.body.append(probe);
      const canvas = rgb(getComputedStyle(probe).backgroundColor);
      probe.remove();
      // The tile over the canvas, through the card's opacity; its WCAG contrast with the canvas.
      const contrast = (selector: string) => {
        const card = document.querySelector(selector)!;
        const opacity = parseFloat(getComputedStyle(card).opacity);
        const tile = rgb(getComputedStyle(card, '::after').backgroundColor);
        const [light, dark] = [
          luminance(tile.map((channel, index) => channel * opacity + canvas[index] * (1 - opacity))),
          luminance(canvas)
        ].sort((a, b) => b - a);
        return (light + 0.05) / (dark + 0.05);
      };
      return {
        path: contrast('.react-flow__node.is-lineage .taxon-node'),
        plain: contrast('.react-flow__node-phylla:not(.is-lineage, .is-focused) .taxon-node')
      };
    });
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ forcedColors: 'active', colorScheme });
    await expect.poll(colours).toMatchObject({ lod: 'far', settling: 0 });
    const { path, plain } = await tileContrasts();
    expect(path, colorScheme).toBeGreaterThanOrEqual(3);
    expect(plain, colorScheme).toBeGreaterThan(1.2);
    expect(path / plain, colorScheme).toBeGreaterThan(2);
  }
});

test('con il contrasto aumentato i rami lontani e attenuati restano leggibili', async ({ page }) => {
  await page.emulateMedia({ contrast: 'more' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  // A local override off the path selected below, next to it, so its amber is read too.
  await markLocalOverrides(page, ['Cupressales']);
  await page.reload();
  await waitForPoster(page);

  const branches = () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLElement>('.tree-canvas')!;
      const resolve = (value: string) => {
        const probe = document.createElement('span');
        probe.style.color = value;
        canvas.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      };
      // WCAG contrast of two opaque colours, read through a 2D canvas, which also
      // takes the oklab and color() forms computed styles use. A colour it cannot
      // read would leave the one before in place: a sentinel makes that an error.
      const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      context.fillStyle = '#010203';
      const sentinel = context.fillStyle;
      const luminance = (color: string) => {
        context.fillStyle = sentinel;
        context.fillStyle = color;
        if (context.fillStyle === sentinel) throw new Error(`The canvas cannot read the colour ${color}`);
        context.clearRect(0, 0, 1, 1);
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
          .map((channel) => channel / 255)
          .map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4))
          .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
      };
      const ratio = (a: string, b: string) => {
        const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (light + 0.05) / (dark + 0.05);
      };
      // A branch's width at zoom 1: the zoom band's factor (see edgeScaleFor) taken out.
      const scale = parseFloat(
        getComputedStyle(document.querySelector('.react-flow__edges')!).getPropertyValue('--edge-k')
      );
      const edges = [...document.querySelectorAll('.react-flow__edge')].map((edge) => {
        const path = edge.querySelector('.react-flow__edge-path')!;
        const style = getComputedStyle(path);
        return {
          kind: edge.classList.contains('is-lineage')
            ? 'lineage'
            : edge.classList.contains('cladogram-edge--override')
              ? 'override'
              : 'plain',
          moving: path.getAnimations().length > 0,
          stroke: style.stroke,
          width: +(parseFloat(style.strokeWidth) / scale).toFixed(2)
        };
      });
      const strokes = (kind: string) => [
        ...new Set(edges.filter((edge) => edge.kind === kind).map((edge) => edge.stroke))
      ];
      const [plain, override] = [strokes('plain'), strokes('override')];
      // What the branches are drawn on: the canvas and every rank column.
      const grounds = [
        resolve('var(--bg-canvas)'),
        ...[...document.querySelectorAll('.rank-band')].map((band) => getComputedStyle(band).backgroundColor)
      ];
      return {
        lod: canvas.dataset.lod,
        settling: edges.filter((edge) => edge.moving).length,
        columns: grounds.length - 1,
        near: resolve('var(--canvas-edge)'),
        far: resolve('var(--canvas-edge-far)'),
        amber: resolve('var(--canvas-edge-override)'),
        plain,
        override,
        lineageWidths: [...new Set(edges.filter((edge) => edge.kind === 'lineage').map((edge) => edge.width))],
        // The weakest branch off the path, plain or override, on any ground.
        weakest: Math.min(
          ...[...plain, ...override].flatMap((stroke) => grounds.map((ground) => ratio(stroke, ground)))
        )
      };
    });
  // Once the canvas settles with the override on screen, every branch off the path reads at 3:1.
  const settled = async (expected: Record<string, unknown>) => {
    await expect.poll(branches).toMatchObject({ ...expected, settling: 0, override: [expect.any(String)] });
    const { near, far, weakest } = await branches();
    expect(far).toBe(near);
    expect(weakest).toBeGreaterThanOrEqual(3);
  };

  // Far away the branches keep their near colour, and they and the override read
  // at 3:1 on the canvas and on every rank column.
  const { near, amber } = await branches();
  await expect.poll(branches).toMatchObject({ lod: 'far', settling: 0, plain: [near], override: [amber] });
  await settled({ lod: 'far', columns: 7 });

  // Around a selection the rest of the tree steps back, overrides too, but still
  // reads at 3:1 there, near and far, in every palette block; the path is heavier.
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinales');
  await page.getByRole('button', { name: /^Pinales ordine/ }).click();
  await expect(page.locator('.inspector').getByRole('heading', { name: 'Pinales', exact: true })).toBeVisible();
  await settled({ lod: 'near', lineageWidths: [3] });
  await page.keyboard.press('f');
  const selectedFar = { lod: 'far', columns: 7, lineageWidths: [3] };
  await settled(selectedFar);
  // The OS palette, then the explicit dark theme under a light and a dark OS, and
  // the explicit light theme under a dark OS.
  await page.emulateMedia({ colorScheme: 'dark' });
  await settled(selectedFar);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Tema: automatico' }).click();
  await page.getByRole('button', { name: 'Tema: chiaro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await settled(selectedFar);
  await page.emulateMedia({ colorScheme: 'dark' });
  await settled(selectedFar);
  await page.getByRole('button', { name: 'Tema: scuro' }).click();
  await page.getByRole('button', { name: 'Tema: automatico' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await settled(selectedFar);
});

/**
 * Edges whose start or end is not on a node's anchor, read from what is rendered:
 * node positions from React Flow's transforms, card sizes from the DOM, and path
 * endpoints from the path data. A card is entered on its left border and left from
 * its right border, at mid height; a junction is entered and left at its lane point.
 */
async function detachedBranches(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const ins: Array<[number, number]> = [];
    const outs: Array<[number, number]> = [];
    const junctions: Array<[number, number]> = [];
    for (const wrapper of document.querySelectorAll<HTMLElement>('.react-flow__node-phylla')) {
      const match = /translate\(\s*(-?[\d.e+-]+)px,\s*(-?[\d.e+-]+)px\)/.exec(wrapper.style.transform);
      if (!match) continue;
      const [x, y] = [Number(match[1]), Number(match[2])];
      const card = wrapper.querySelector<HTMLElement>('article.taxon-node');
      const box = card ?? wrapper.querySelector<HTMLElement>('.branch-node')!;
      const centerY = y + box.offsetHeight / 2;
      ins.push([card ? x : x + box.offsetWidth, centerY]);
      outs.push([x + box.offsetWidth, centerY]);
      if (!card) junctions.push([x + box.offsetWidth, centerY]);
    }
    const same = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
    const edges = [...document.querySelectorAll('.react-flow__edge-path')].map((path) => {
      const numbers = (path.getAttribute('d') ?? '').match(/-?[\d.]+(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
      return {
        start: [numbers[0], numbers[1]] as [number, number],
        end: [numbers.at(-2)!, numbers.at(-1)!] as [number, number]
      };
    });
    return {
      nodes: ins.length,
      edges: edges.length,
      junctions: junctions.length,
      detachedStarts: edges.filter((edge) => !outs.some((anchor) => same(edge.start, anchor))).length,
      detachedEnds: edges.filter((edge) => !ins.some((anchor) => same(edge.end, anchor))).length,
      // Each fork closes: a single branch ends where all of its arms (two or more) start.
      openForks: junctions.filter(
        (point) =>
          edges.filter((edge) => same(edge.end, point)).length !== 1 ||
          edges.filter((edge) => same(edge.start, point)).length < 2
      ).length
    };
  });
}

/** Whether the rendered canvas is one tree whose branches all meet their anchors, whatever its shape. */
async function attachedTree(page: import('@playwright/test').Page) {
  const { nodes, edges, junctions, ...detached } = await detachedBranches(page);
  // One root, and every other node reached by exactly one branch.
  return { tree: edges > 0 && edges === nodes - 1, forks: junctions > 0, ...detached };
}

test('ogni biforcazione si chiude e i rami toccano i bordi delle schede', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // The fitted landing view renders the whole tree.
  const attached = { tree: true, forks: true, detachedStarts: 0, detachedEnds: 0, openForks: 0 };
  await expect.poll(() => attachedTree(page), { timeout: 10_000 }).toEqual(attached);

  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node--detailed').count(), { timeout: 20_000 }).toBeGreaterThan(200);
  await expect.poll(() => attachedTree(page), { timeout: 10_000 }).toEqual(attached);

  // A rank filter leaves anonymous clades with a single child: the branch runs
  // straight through them, with no one-armed fork left behind.
  await openSearch(page);
  await page
    .getByRole('region', { name: 'Filtra per rango' })
    .getByRole('button', { name: 'GENERE', exact: true })
    .click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => attachedTree(page), { timeout: 10_000 }).toEqual(attached);
  await page.getByRole('button', { name: 'Compatti', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node--detailed').count(), { timeout: 20_000 }).toBe(0);
  await expect.poll(() => attachedTree(page), { timeout: 10_000 }).toEqual(attached);
});

/** The junctions of a plan, from its root down. */
function planJunctions(junction: Junction): Junction[] {
  return [junction, ...junction.arms.flatMap((arm) => ('childId' in arm ? [] : planJunctions(arm)))];
}

/**
 * Every rendered junction, read from the DOM: the plan junction it stands for,
 * its stroke, shape and status, and its arms (the paths that leave its lane
 * point), each with its stroke, inline dash and whether it turns a rounded corner.
 */
async function junctionCensus(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const paths = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].map((path) => ({
      d: path.getAttribute('d') ?? '',
      start:
        (path.getAttribute('d') ?? '')
          .match(/-?[\d.]+(?:e[-+]?\d+)?/gi)
          ?.slice(0, 2)
          .map(Number) ?? [],
      stroke: path.closest('g[data-stroke]')?.getAttribute('data-stroke') ?? null,
      uncertain: path.closest('g[data-placement="uncertain"]') !== null,
      target: path.closest<SVGGElement>('.react-flow__edge')?.dataset.id ?? '',
      dash: path.style.strokeDasharray,
      computedDash: getComputedStyle(path).strokeDasharray,
      drop: Number((path.getAttribute('d') ?? '').match(/-?[\d.]+(?:e[-+]?\d+)?/gi)?.at(-1)) - 0
    }));
    return [...document.querySelectorAll<HTMLElement>('.react-flow__node-phylla')].flatMap((wrapper) => {
      const junction = wrapper.querySelector<HTMLElement>('.branch-node');
      if (!junction) return [];
      const match = /translate\(\s*(-?[\d.e+-]+)px,\s*(-?[\d.e+-]+)px\)/.exec(wrapper.style.transform)!;
      const lane = [Number(match[1]) + junction.offsetWidth, Number(match[2]) + junction.offsetHeight / 2];
      const arms = paths.filter((path) => Math.hypot(path.start[0] - lane[0], path.start[1] - lane[1]) < 0.01);
      return [
        {
          lane,
          parent: junction.dataset.planParent,
          junction: junction.dataset.planJunction,
          stroke: junction.dataset.stroke,
          shape: junction.dataset.shape,
          status: junction.dataset.status,
          arms: arms.map(({ d, stroke, uncertain, target, dash, computedDash, drop }) => ({
            stroke,
            uncertain,
            target,
            dashed: Boolean(dash),
            computedDash,
            rounded: d.includes('Q'),
            drop: drop - lane[1]
          }))
        }
      ];
    });
  });
}

test('ogni giunzione disegnata segue il piano verificato su Open Tree', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // The fitted landing view renders the whole tree, so every plan junction is drawn.
  const expected = Object.values(BRANCH_SUPPORT.parents)
    .flatMap((plan) =>
      planJunctions(plan.root).map((junction) => ({
        key: `${plan.parentId}:${junction.id}`,
        stroke: junction.stroke,
        shape: junction.shape,
        status: junction.status,
        arms: junction.arms.length
      }))
    )
    .sort((a, b) => a.key.localeCompare(b.key));
  expect(expected).toHaveLength(BRANCH_SUPPORT.counts.junctions.total);
  const census = async () => {
    const junctions = await junctionCensus(page);
    return junctions
      .map(({ parent, junction, stroke, shape, status, arms }) => ({
        key: `${parent}:${junction}`,
        stroke,
        shape,
        status,
        arms: arms.length
      }))
      .sort((a, b) => a.key.localeCompare(b.key));
  };
  await expect.poll(census, { timeout: 10_000 }).toEqual(expected);

  const junctions = await junctionCensus(page);
  for (const junction of junctions) {
    const label = `${junction.parent}:${junction.junction}`;
    // Each arm carries its junction's stroke, and only dashed arms carry a dash: those of an uncertain
    // grouping, and those into a taxon whose placement Open Tree disputes.
    expect(
      junction.arms.map(({ stroke, dashed }) => ({ stroke, dashed })),
      label
    ).toEqual(
      junction.arms.map(({ uncertain }) => ({
        stroke: junction.stroke,
        dashed: junction.stroke === 'dashed' || uncertain
      }))
    );
  }
  // The arms Open Tree places elsewhere hang from forks their evidence leaves solid (the lead's checks).
  const armInto = (name: string) =>
    junctions
      .flatMap((junction) => junction.arms.map((arm) => ({ ...arm, fork: junction })))
      .find((arm) => arm.target === seedPlacementInto(name))!;
  for (const name of ['Metteniusales', 'Pinales', 'Dilleniales', 'Vitales']) {
    expect(armInto(name), name).toMatchObject({ uncertain: true, dashed: true, fork: { stroke: 'solid' } });
  }
  // The dashed rake of #0357: on each side of its junction, every inner arm repeats the outermost arm's dashes
  // as far as its T, so they coincide on the bar they share (then it fits its own run to its card: see the
  // phase test).
  const campanulids = junctions.find((junction) => junction.parent === 'legacy-0357' && junction.junction === 'root')!;
  // Where a dash pattern switches between ink and gap, as far as `upTo`, repeating as SVG does.
  const switches = (dash: string, upTo: number) => {
    const steps = dash.split(/[ ,]+/).map(parseFloat);
    const at: number[] = [];
    for (let length = 0, index = 0; index < 10_000; index += 1) {
      length += steps[index % steps.length];
      if (length >= upTo - 0.01) break;
      at.push(length);
    }
    return at;
  };
  for (const side of [-1, 1]) {
    const onSide = campanulids.arms.filter((arm) => Math.sign(Math.round(arm.drop)) === side);
    expect(onSide.every((arm) => arm.dashed)).toBe(true);
    const outer = onSide.reduce((best, arm) => (Math.abs(arm.drop) > Math.abs(best.drop) ? arm : best));
    for (const arm of onSide.filter((candidate) => candidate !== outer)) {
      const own = switches(arm.computedDash, Math.abs(arm.drop));
      const outers = switches(outer.computedDash, Math.abs(arm.drop));
      expect(own.length, `side ${side}`).toBe(outers.length);
      own.forEach((at, index) => expect(at).toBeCloseTo(outers[index], 2));
    }
  }
  expect(campanulids.arms.filter((arm) => Math.round(arm.drop) !== 0).length).toBeGreaterThan(2);

  // Crassula's three species leave one bar, from the one lane point: the top arm
  // rounds its corner, the middle one meets the bar in a clean T, and so does the
  // lowest, since the bar goes on into Crassula's coverage mark.
  const crassula = junctions.find((junction) => junction.parent === 'legacy-0164' && junction.junction === 'root')!;
  expect(crassula.shape).toBe('rake');
  expect(crassula.arms.map((arm) => arm.rounded).sort()).toEqual([false, false, true]);

  // The groupings the studies reject are not drawn: their arms hang from the rake
  // above, the mesangiosperm backbone's four, the core lamiid orders' five, and
  // the core campanulids', a dashed rake (Open Tree contradicts #0357).
  const drawn = (parent: string, junction = 'root') =>
    junctions.find((item) => item.parent === parent && item.junction === junction)!;
  const summary = ({ shape, stroke, arms }: (typeof junctions)[number]) => ({ shape, stroke, arms: arms.length });
  expect(summary(drawn('legacy-0039'))).toEqual({ shape: 'rake', stroke: 'solid', arms: 4 });
  expect(summary(drawn('legacy-0314', 'jcd9253d9'))).toEqual({ shape: 'rake', stroke: 'solid', arms: 5 });
  expect(summary(drawn('legacy-0357'))).toEqual({ shape: 'rake', stroke: 'dashed', arms: 5 });
  // A child Open Tree nests in a sibling leaves the fork as its evidence draws it:
  // the euasterids (ten studies, none against) and (Pinopsida, Gnetopsida) are solid.
  expect(summary(drawn('legacy-0313'))).toEqual({ shape: 'fork', stroke: 'solid', arms: 2 });
  expect(summary(drawn('legacy-0007', 'ja5be5cd7'))).toEqual({ shape: 'fork', stroke: 'solid', arms: 2 });
});

/**
 * How the rendered forks sit, read like `detachedBranches`: the forks with no arm
 * leaving their lane, the forks with a card between their lane and their nearest
 * child, and the x of each named card.
 */
async function forkPlacement(page: import('@playwright/test').Page, names: string[]) {
  return page.evaluate((names) => {
    const cards: Array<{ name: string; left: number; right: number }> = [];
    const lanes: Array<[number, number]> = [];
    for (const wrapper of document.querySelectorAll<HTMLElement>('.react-flow__node-phylla')) {
      const match = /translate\(\s*(-?[\d.e+-]+)px,\s*(-?[\d.e+-]+)px\)/.exec(wrapper.style.transform);
      if (!match) continue;
      const [x, y] = [Number(match[1]), Number(match[2])];
      const card = wrapper.querySelector<HTMLElement>('article.taxon-node');
      if (card) cards.push({ name: card.getAttribute('aria-label') ?? '', left: x, right: x + card.offsetWidth });
      else {
        const junction = wrapper.querySelector<HTMLElement>('.branch-node')!;
        lanes.push([x + junction.offsetWidth, y + junction.offsetHeight / 2]);
      }
    }
    const edges = [...document.querySelectorAll('.react-flow__edge-path')].map(
      (path) => (path.getAttribute('d') ?? '').match(/-?[\d.]+(?:e[-+]?\d+)?/gi)?.map(Number) ?? []
    );
    // The x where each arm of a fork ends, at its child's left border.
    const armEnds = lanes.map(([laneX, laneY]) =>
      edges
        .filter((numbers) => Math.hypot(numbers[0] - laneX, numbers[1] - laneY) < 0.01)
        .map((numbers) => numbers.at(-2)!)
    );
    return {
      forks: lanes.length,
      armless: armEnds.filter((ends) => !ends.length).length,
      farForks: lanes.filter(([laneX], index) => {
        const ends = armEnds[index];
        if (!ends.length) return false;
        const nearest = Math.min(...ends);
        return cards.some((card) => card.left > laneX && card.right < nearest);
      }).length,
      xs: names.map((name) => cards.find((card) => card.name === name)?.left)
    };
  }, names);
}

test('le biforcazioni stanno accanto ai figli e i cladi fratelli si allineano', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // mesangiosperme's fork: its three clades share one column.
  const clades = ['magnoliidi', 'monocotiledoni', 'eudicotiledoni'];
  for (const appearance of ['Compatti', 'Dettagliati']) {
    if (appearance === 'Dettagliati') {
      await page.getByRole('button', { name: appearance, exact: true }).click();
      await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
      await expect.poll(() => page.locator('.taxon-node--detailed').count(), { timeout: 20_000 }).toBeGreaterThan(200);
    }
    await expect
      .poll(async () => {
        const { forks, armless, farForks, xs } = await forkPlacement(page, clades);
        return { forks: forks > 0, armless, farForks, aligned: xs.every((x) => x !== undefined && x === xs[0]) };
      })
      .toEqual({ forks: true, armless: 0, farForks: 0, aligned: true });
  }
});

test('il percorso resta sopra i rami attenuati e gli override restano ambra da lontano', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // Two local overrides in place, one on Larix decidua's path and one off it.
  await markLocalOverrides(page, ['Larix decidua', 'Cupressales']);
  await page.reload();
  await waitForPoster(page);

  const strokes = () =>
    page.evaluate(() => {
      const canvas = document.querySelector<HTMLElement>('.tree-canvas')!;
      // Resolve a colour expression the way the canvas does.
      const resolve = (value: string) => {
        const probe = document.createElement('span');
        probe.style.color = value;
        canvas.append(probe);
        const color = getComputedStyle(probe).color;
        probe.remove();
        return color;
      };
      const edges = [...document.querySelectorAll('.react-flow__edge')].map((edge) => {
        const path = edge.querySelector('.react-flow__edge-path')!;
        const style = getComputedStyle(path);
        const kind = edge.classList.contains('is-lineage')
          ? 'lineage'
          : edge.classList.contains('cladogram-edge--override')
            ? 'override'
            : 'plain';
        return {
          kind,
          // Still easing between colours: a transition starts from the old colour.
          moving: path.getAnimations().length > 0,
          stroke: style.stroke,
          opacity: style.opacity,
          z: getComputedStyle(edge.parentElement!).zIndex
        };
      });
      const summary = (kind: string) => {
        const list = edges.filter((edge) => edge.kind === kind);
        return {
          strokes: [...new Set(list.map((edge) => edge.stroke))],
          opacities: [...new Set(list.map((edge) => edge.opacity))],
          z: [...new Set(list.map((edge) => edge.z))]
        };
      };
      // The share of its own colour a dimmed branch keeps at this level of detail.
      const mix = getComputedStyle(document.querySelector('.react-flow__edge')!).getPropertyValue('--edge-dim-mix');
      const dim = (color: string) => resolve(`color-mix(in srgb, ${color} ${mix}, var(--bg-canvas))`);
      return {
        lod: canvas.dataset.lod,
        // A sample only counts once every branch has settled on its colour.
        settling: edges.filter((edge) => edge.moving).length,
        lineage: summary('lineage'),
        override: summary('override'),
        plain: summary('plain'),
        cards: [
          ...new Set(
            [...document.querySelectorAll('.react-flow__node-phylla')].map((node) => getComputedStyle(node).zIndex)
          )
        ],
        tokens: {
          accent: resolve('var(--accent)'),
          override: resolve('var(--canvas-edge-override)'),
          far: resolve('var(--canvas-edge-far)'),
          dimOverride: dim('var(--canvas-edge-override)'),
          dimFar: dim('var(--canvas-edge-far)')
        }
      };
    });

  // The legend keys the amber arms too, with a swatch in their colour.
  const legend = page.getByRole('list', { name: 'Legenda del cladogramma' });
  await expect(legend.getByRole('listitem')).toHaveText([
    'Relazione sostenuta o data dalla classificazione',
    /^Relazione o posizione incerta: /,
    'Ordine di divergenza non noto',
    'Collocazione locale · override con fonte'
  ]);

  // Far away, with nothing selected, an override keeps its own colour.
  const { tokens } = await strokes();
  expect(
    await legend
      .locator('.cladogram-legend__override .cladogram-legend__swatch line')
      .evaluate((line) => getComputedStyle(line).stroke)
  ).toBe(tokens.override);
  expect(tokens.override).not.toBe(tokens.far);
  await expect.poll(strokes, { timeout: 10_000 }).toMatchObject({
    lod: 'far',
    settling: 0,
    override: { strokes: [tokens.override], opacities: ['1'] },
    plain: { strokes: [tokens.far], opacities: ['1'] }
  });
  // How far LOD dims a branch, read now that the canvas is at that level. Every
  // state colour is opaque, or the arms and trunk overlapping at a fork would
  // composite into a darker dot.
  const { dimOverride, dimFar } = (await strokes()).tokens;
  for (const color of [tokens.accent, tokens.override, dimOverride, dimFar]) expect(color).not.toMatch(/rgba|\//);

  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix decidua');
  await page.getByRole('button', { name: /^Larix decidua specie/ }).click();
  await expect(page.locator('.inspector').getByRole('heading', { name: 'Larix decidua', exact: true })).toBeVisible();
  await page.keyboard.press('f');
  await expect(page.locator('.react-flow__edge.is-lineage.cladogram-edge--override')).toHaveCount(1);

  // The whole path, overridden or not, is painted in the accent above the other
  // branches, which step back with an opaque colour, never with opacity. Cards
  // stay above every branch.
  await expect.poll(strokes, { timeout: 10_000 }).toMatchObject({
    lod: 'far',
    settling: 0,
    lineage: { strokes: [tokens.accent], opacities: ['1'], z: ['1'] },
    override: { strokes: [dimOverride], opacities: ['1'], z: ['0'] },
    plain: { strokes: [dimFar], opacities: ['1'], z: ['0'] },
    cards: ['2']
  });
  // Compact tiles are as thin as the branches: the path's tiles take the path's colour, so it reads as one line,
  // never as a dash, which means an uncertain branch; the selected one at its end is deeper.
  const tiles = () =>
    page.evaluate(() => {
      const tile = (selector: string) => [
        ...new Set(
          [...document.querySelectorAll(`${selector} .taxon-node`)].map(
            (card) => getComputedStyle(card, '::after').backgroundColor
          )
        )
      ];
      return { path: tile('.react-flow__node.is-lineage'), selected: tile('.react-flow__node.is-focused') };
    });
  await expect.poll(tiles).toMatchObject({ path: [tokens.accent] });
  const { selected } = await tiles();
  expect(selected).toHaveLength(1);
  expect(selected[0]).not.toBe(tokens.accent);
});

/** Presses Tab until a card has keyboard focus, and returns its name (null if none within `max` presses). */
async function tabToCard(page: import('@playwright/test').Page, max: number) {
  const focusedCard = () =>
    page.evaluate(() => {
      const active = document.activeElement;
      return active?.classList.contains('react-flow__node-phylla')
        ? (active.querySelector(':scope > article.taxon-node')?.getAttribute('aria-label') ?? null)
        : null;
    });
  for (let presses = 0; presses < max; presses += 1) {
    const name = await focusedCard();
    if (name) return name;
    await page.keyboard.press('Tab');
  }
  return focusedCard();
}

/**
 * Page points on the visible canvas, clear of every card (by 24 px) and of the
 * floating chrome: one on a branch, and one inside a rank column away from any
 * branch. Branch points come from the path geometry, not from hit testing.
 */
async function emptySpots(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const flow = document.querySelector('.react-flow')!.getBoundingClientRect();
    const view = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform);
    const toPage = (point: DOMPoint) => ({
      x: flow.left + view.m41 + point.x * view.m11,
      y: flow.top + view.m42 + point.y * view.m11
    });
    const right = Math.min(flow.right, document.querySelector('.inspector')?.getBoundingClientRect().left ?? Infinity);
    const onCanvas = (x: number, y: number) =>
      x > flow.left + 40 && x < right - 40 && y > flow.top + 40 && y < flow.bottom - 90;
    const cards = [...document.querySelectorAll('article.taxon-node')].map((card) => card.getBoundingClientRect());
    const clearOfCards = (x: number, y: number) =>
      cards.every((box) => x < box.left - 24 || x > box.right + 24 || y < box.top - 24 || y > box.bottom + 24);
    const branchPoints = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].flatMap((path) => {
      const length = path.getTotalLength();
      return Array.from({ length: Math.ceil(length / 4) + 1 }, (_, index) =>
        toPage(path.getPointAtLength(Math.min(length, index * 4)))
      );
    });
    const branch = branchPoints.find(({ x, y }) => onCanvas(x, y) && clearOfCards(x, y)) ?? null;
    const bands = [...document.querySelectorAll('.react-flow__node-rankBand')].map((band) =>
      band.getBoundingClientRect()
    );
    let band: { x: number; y: number } | null = null;
    for (let y = flow.top + 40; !band && y < flow.bottom - 90; y += 8) {
      for (let x = flow.left + 40; !band && x < right - 40; x += 8) {
        const inColumn = bands.some((box) => x > box.left + 8 && x < box.right - 8 && y > box.top && y < box.bottom);
        const clearOfBranches = branchPoints.every((point) => Math.hypot(point.x - x, point.y - y) > 24);
        if (inColumn && clearOfCards(x, y) && clearOfBranches) band = { x, y };
      }
    }
    return { branch, band };
  });
}

test('i rami sono solo disegno: un clic o un trascinamento su un ramo arrivano alla tela', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // No branch is a Tab stop or announced: the cards carry the tree.
  await expect.poll(() => page.locator('.react-flow__edge').count()).toBeGreaterThan(400);
  await expect(page.locator('.react-flow__edge[tabindex]')).toHaveCount(0);
  await expect(page.locator('.react-flow__edge:not([aria-hidden="true"])')).toHaveCount(0);

  const inspector = page.locator('.inspector');
  const select = async (name: string, rank: string) => {
    await openSearch(page);
    await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill(name);
    await page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)} ${rank}`) }).click();
    await expect(inspector.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
    await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  };
  await select('Pinopsida', 'classe');

  // A drag that starts on a branch pans the view, like one from any empty spot,
  // and leaves the selection alone.
  const start = (await emptySpots(page)).branch!;
  expect(start).not.toBeNull();
  const before = await viewportTransform(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + 40, { steps: 6 });
  await page.mouse.move(start.x + 120, start.y + 80, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const after = await viewportTransform(page);
      return Math.min(after.x - before.x, after.y - before.y);
    })
    .toBeGreaterThan(30);
  await expect(inspector.getByRole('heading', { name: 'Pinopsida', exact: true })).toBeVisible();

  // A click on a branch is a click on the canvas: it clears the selection.
  const branch = (await emptySpots(page)).branch!;
  expect(branch).not.toBeNull();
  await page.mouse.click(branch.x, branch.y);
  await expect(inspector).toHaveCount(0);
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-focus');

  // So is a click inside a rank column, away from cards and branches, where the
  // canvas keeps its grab cursor.
  await select('Pinaceae', 'famiglia');
  const column = (await emptySpots(page)).band!;
  expect(column).not.toBeNull();
  await page.mouse.move(column.x, column.y);
  expect(await page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)!).cursor, column)).toBe(
    'grab'
  );
  await page.mouse.click(column.x, column.y);
  await expect(inspector).toHaveCount(0);
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-focus');
});

test('una sola selezione: l’anello segue la selezione dell’app', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinaceae');
  await page.getByRole('button', { name: /^Pinaceae famiglia/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();

  // Cards drawn with the selection ring (a flush 2 px spread), and React Flow's
  // own selection, which the app does not use.
  const selection = () =>
    page.evaluate(() => ({
      rings: [...document.querySelectorAll('article.taxon-node')]
        .filter((card) =>
          getComputedStyle(card)
            .boxShadow.split(/,(?![^(]*\))/)
            .some((layer) => {
              const [, , blur, spread] = (layer.match(/-?[\d.]+px/g) ?? []).map(Number.parseFloat);
              return blur === 0 && spread === 2;
            })
        )
        .map((card) => card.getAttribute('aria-label')),
      flowSelected: document.querySelectorAll('.react-flow__node.selected, .react-flow__edge.selected').length
    }));

  await page.locator('article[aria-label="Pinaceae"]').click();
  await expect(page.locator('.inspector').getByRole('heading', { name: 'Pinaceae', exact: true })).toBeVisible();
  await expect.poll(selection).toEqual({ rings: ['Pinaceae'], flowSelected: 0 });

  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Cupressaceae');
  await page.getByRole('button', { name: /^Cupressaceae famiglia/ }).click();
  await expect(page.locator('.inspector').getByRole('heading', { name: 'Cupressaceae', exact: true })).toBeVisible();
  await expect(page.locator('article[aria-label="Pinaceae"]')).toBeVisible();
  await expect.poll(selection).toEqual({ rings: ['Cupressaceae'], flowSelected: 0 });

  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector')).toHaveCount(0);
  await expect.poll(selection).toEqual({ rings: [], flowSelected: 0 });
});

test('il Tab raggiunge subito le schede, con un anello di fuoco, e Invio o Spazio le aprono', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // From the top of the page, past the top bar: the branches are no Tab stops.
  const name = (await tabToCard(page, 10))!;
  expect(name).toBeTruthy();

  // Focus sits on React Flow's wrapper: it carries the name, and the card shows the ring.
  const wrapper = page
    .locator('.react-flow__node-phylla')
    .filter({ has: page.locator(`article[aria-label="${name}"]`) });
  await expect(wrapper).toBeFocused();
  await expect(wrapper).toHaveAccessibleName(new RegExp(`^${escapeRegExp(name)}, `));
  await expect(wrapper.locator('article.taxon-node')).toHaveCSS('outline-style', 'solid');

  // Enter selects it as a click does; Escape closes it and leaves focus on the card.
  const heading = page.locator('.inspector').getByRole('heading', { name, exact: true });
  await page.keyboard.press('Enter');
  await expect(heading).toBeVisible();
  await expect(wrapper).toHaveClass(/\bis-focused\b/);
  await expect(page.locator('.react-flow__node.is-focused')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.inspector')).toHaveCount(0);
  await expect(wrapper).toBeFocused();
  await page.keyboard.press(' ');
  await expect(heading).toBeVisible();
});

test('da lontano la scheda col fuoco resta visibile anche nella vista dettagliata', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node--detailed').count(), { timeout: 20_000 }).toBeGreaterThan(200);
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  expect(await tabToCard(page, 20)).toBeTruthy();

  // At the landing view a detailed card is a tile a few pixels tall, and the ring
  // around it, held inside the gap between rows, is under a pixel. So the tile
  // carries a frame, over a pixel wide on screen, that selection does not replace:
  // a focused, selected tile keeps the frame around its accent centre.
  const tile = () =>
    page.evaluate(() => {
      const card = document.activeElement!.querySelector(':scope > article.taxon-node')!;
      const after = getComputedStyle(card, '::after');
      const zoom = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform)
        .m11;
      const inset = after.boxShadow.includes('inset') ? (after.boxShadow.match(/-?[\d.]+px/g) ?? []) : [];
      const probe = document.createElement('span');
      probe.style.color = 'var(--accent)';
      document.body.append(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return {
        frame: inset.length ? Number.parseFloat(inset.at(-1)!) * zoom : 0,
        accentFill: after.backgroundColor === accent
      };
    });
  const focused = await tile();
  expect(focused.frame).toBeGreaterThan(1);
  expect(focused.accentFill).toBe(false);

  await page.keyboard.press('Enter');
  await expect(page.locator('.inspector')).toBeVisible();
  await expect.poll(tile).toMatchObject({ accentFill: true });
  expect((await tile()).frame).toBeGreaterThan(1);
});

test('drawer di ricerca e inspector sono overlay sulla tela', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto('/');
  await waitForPoster(page);
  const canvasBefore = await page.locator('.tree-canvas').boundingBox();
  expect(canvasBefore?.width).toBe(1024);
  await expect(page.locator('.sidebar, .inspector')).toHaveCount(0);

  await page.keyboard.press('/');
  const searchInput = page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true });
  await expect(searchInput).toBeVisible();
  await expect(searchInput).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#search-drawer')).toHaveCount(0);

  await openSearch(page);
  await searchInput.fill('Ginkgo biloba');
  await expect(page.getByText('267 verificati · 68 da revisionare')).toBeVisible();
  await page.getByRole('button', { name: /^Ginkgo biloba specie/ }).click();
  const inspector = page.locator('.inspector');
  await expect(inspector.getByRole('heading', { name: 'Ginkgo biloba', exact: true })).toBeVisible();
  await expect(inspector.getByText('Verificato con fonte')).toBeVisible();
  const lineage = inspector.getByRole('list', { name: 'Percorso completo dalla radice al taxon selezionato' });
  await expect(lineage).toBeVisible();
  await expect(lineage.getByRole('listitem').first()).toContainText('Eukaryota');
  await expect(lineage.getByRole('listitem').last()).toContainText('Ginkgo biloba');
  expect(await lineage.getByRole('listitem').count()).toBeGreaterThan(5);
  await inspector.getByRole('button', { name: 'Fonti', exact: true }).click();
  await expect(inspector.getByRole('heading', { name: /Catalogue of Life eXtended Release/ })).toBeVisible();
  await expect(inspector.getByRole('heading', { name: /Open Tree of Life/ })).toBeVisible();
  const treccaniSource = inspector.locator('article').filter({ hasText: 'Treccani, Vocabolario online — Ginco' });
  await expect(treccaniSource).toBeVisible();
  await expect(treccaniSource.getByRole('link', { name: 'Apri fonte' })).toHaveAttribute(
    'href',
    'https://www.treccani.it/vocabolario/ginco/'
  );
  await expect(page.locator('#search-drawer')).toHaveCount(0);
  const canvasWithInspector = await page.locator('.tree-canvas').boundingBox();
  expect(canvasWithInspector).toEqual(canvasBefore);

  await page.locator('.react-flow__pane').click({ position: { x: 500, y: 80 } });
  await expect(inspector).toHaveCount(0);
});

test('gestisce tag botanici a due livelli e li usa in card e ricerca', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Hoya kerrii');
  await page.getByRole('button', { name: /^Hoya kerrii specie/ }).click();
  const inspector = page.locator('.inspector');
  await expect(inspector.getByRole('heading', { name: 'Tag botanici' })).toBeVisible();
  await expect(inspector.getByText('Nessun tag assegnato.')).toBeVisible();
  await inspector.getByRole('button', { name: 'Aggiungi', exact: true }).click();

  const editor = page.getByRole('dialog', { name: 'Tag di Hoya kerrii' });
  await expect(editor).toBeVisible();
  await editor.getByRole('checkbox', { name: 'Portamento: Rampicante' }).check();
  await editor.getByRole('combobox', { name: 'Tema del nuovo tag' }).selectOption({ label: 'Nuovo tema…' });
  await editor.getByRole('textbox', { name: 'Nome tema' }).fill('Collezione');
  await editor.getByRole('textbox', { name: 'Nome tag' }).fill('Preferita');
  await editor.getByRole('button', { name: 'Salva tag' }).click();

  await expect(editor).toHaveCount(0);
  const inspectorTags = inspector.locator('.taxon-tags');
  await expect(inspectorTags.getByText('Portamento', { exact: true })).toBeVisible();
  await expect(inspectorTags.getByLabel('Portamento: Rampicante')).toBeVisible();
  await expect(inspectorTags.getByText('Collezione', { exact: true })).toBeVisible();
  await expect(inspectorTags.getByLabel('Collezione: Preferita')).toBeVisible();

  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Hoya kerrii');
  await page.getByRole('button', { name: /^Hoya kerrii specie/ }).click();
  const card = page.locator('article.taxon-node--detailed[aria-label="Hoya kerrii"]');
  await expect(card.getByLabel('Portamento: Rampicante')).toBeVisible();
  await expect(card.getByLabel('Collezione: Preferita')).toBeVisible();

  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await openSearch(page);
  const search = page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true });
  await search.fill('Preferita');
  await expect(page.getByRole('button', { name: /^Hoya kerrii specie/ })).toBeVisible();

  await page.reload();
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Preferita');
  await page.getByRole('button', { name: /^Hoya kerrii specie/ }).click();
  await inspector.getByRole('button', { name: 'Modifica', exact: true }).click();
  const persistedEditor = page.getByRole('dialog', { name: 'Tag di Hoya kerrii' });
  await expect(persistedEditor.getByRole('checkbox', { name: 'Collezione: Preferita' })).toBeChecked();
  await persistedEditor.getByRole('checkbox', { name: 'Collezione: Preferita' }).uncheck();
  await persistedEditor.getByRole('button', { name: 'Salva tag' }).click();
  await expect(inspector.getByText('Preferita')).toHaveCount(0);
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Preferita');
  await expect(page.getByText('Nessun elemento corrisponde alla ricerca.')).toBeVisible();
});

test('rotella e trackpad spostano la tela in entrambe le direzioni senza zoomare la pagina', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  const pane = page.locator('.react-flow__pane');
  const paneBox = await pane.boundingBox();
  expect(paneBox).not.toBeNull();
  await page.mouse.move(paneBox!.x + paneBox!.width / 2, paneBox!.y + paneBox!.height / 2);

  const before = await viewportTransform(page);
  await page.mouse.wheel(0, 180);
  await expect
    .poll(async () => {
      const current = await viewportTransform(page);
      return Math.abs(current.y - before.y);
    })
    .toBeGreaterThan(20);
  const afterVertical = await viewportTransform(page);
  expect(afterVertical.x).toBeCloseTo(before.x, 1);
  expect(afterVertical.zoom).toBeCloseTo(before.zoom, 5);

  await page.mouse.wheel(180, 0);
  await expect
    .poll(async () => {
      const current = await viewportTransform(page);
      return Math.abs(current.x - afterVertical.x);
    })
    .toBeGreaterThan(20);
  const afterHorizontal = await viewportTransform(page);
  expect(afterHorizontal.y).toBeCloseTo(afterVertical.y, 1);
  expect(afterHorizontal.zoom).toBeCloseTo(before.zoom, 5);

  const zoomGuardState = await page.evaluate(() => {
    const blockedShortcut = new KeyboardEvent('keydown', {
      key: '-',
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    });
    const allowedShortcut = new KeyboardEvent('keydown', {
      key: '-',
      bubbles: true,
      cancelable: true
    });
    const blockedWheel = new WheelEvent('wheel', {
      ctrlKey: true,
      bubbles: true,
      cancelable: true
    });
    window.dispatchEvent(blockedShortcut);
    window.dispatchEvent(allowedShortcut);
    document.querySelector('.topbar')?.dispatchEvent(blockedWheel);
    return {
      blockedShortcut: blockedShortcut.defaultPrevented,
      allowedShortcut: allowedShortcut.defaultPrevented,
      blockedWheel: blockedWheel.defaultPrevented
    };
  });
  expect(zoomGuardState).toEqual({
    blockedShortcut: true,
    allowedShortcut: false,
    blockedWheel: true
  });

  const documentZoomBefore = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    devicePixelRatio: window.devicePixelRatio,
    visualScale: window.visualViewport?.scale ?? 1
  }));
  const beforePinch = await viewportTransform(page);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect
    .poll(async () => Math.abs((await viewportTransform(page)).zoom - beforePinch.zoom))
    .toBeGreaterThan(0.01);
  expect(
    await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      devicePixelRatio: window.devicePixelRatio,
      visualScale: window.visualViewport?.scale ?? 1
    }))
  ).toEqual(documentZoomBefore);
  await expect.poll(() => page.evaluate(() => ({ x: window.scrollX, y: window.scrollY }))).toEqual({ x: 0, y: 0 });
});

test('apre i flussi di taxon, audit e backup dalla shell alleggerita', async ({ page }) => {
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('button', { name: 'Aggiungi taxon' }).click();
  await expect(page.getByRole('heading', { name: 'Aggiungi un taxon' })).toBeVisible();
  expect(
    await page.evaluate(() => {
      const shortcut = new KeyboardEvent('keydown', {
        key: '=',
        metaKey: true,
        bubbles: true,
        cancelable: true
      });
      window.dispatchEvent(shortcut);
      return shortcut.defaultPrevented;
    })
  ).toBe(true);
  await page.getByRole('button', { name: 'Chiudi', exact: true }).click();
  await page.getByRole('button', { name: 'Audit' }).click();
  await expect(page.getByRole('heading', { name: 'Controllo scientifico globale' })).toBeVisible();
  await page.getByRole('button', { name: 'Chiudi' }).last().click();
  await page.getByRole('button', { name: 'Backup' }).click();
  await expect(page.getByRole('heading', { name: 'Backup locale' })).toBeVisible();
});

test('crea e modifica un esemplare dall’inspector overlay', async ({ page }) => {
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Ginkgo biloba');
  await page.getByRole('button', { name: /^Ginkgo biloba specie/ }).click();
  await page.getByRole('button', { name: 'Esemplari 0' }).click();
  await page.getByRole('button', { name: 'Nuovo esemplare' }).click();
  await page.getByRole('textbox', { name: 'Nome personale *', exact: true }).fill('Ginkgo del terrazzo');
  await page.getByRole('textbox', { name: 'Luogo', exact: true }).fill('Terrazzo');
  await page.getByRole('textbox', { name: 'Etichette esemplare', exact: true }).fill('vaso, personale');
  await page.getByRole('button', { name: 'Salva esemplare' }).click();
  await expect(page.getByRole('button', { name: 'Esemplari 1' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ginkgo del terrazzo' })).toBeVisible();
  await page.getByRole('button', { name: 'Modifica esemplare' }).click();
  await page.getByRole('textbox', { name: 'Nome personale *', exact: true }).fill('Ginkgo sul balcone');
  await page.getByRole('button', { name: 'Salva modifiche' }).click();
  await expect(page.getByRole('heading', { name: 'Ginkgo sul balcone' })).toBeVisible();

  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  const specimenBadge = page.locator(
    'article.taxon-node--detailed[aria-label="Ginkgo biloba"] .taxon-node__specimen-count'
  );
  await expect(specimenBadge).toBeVisible();
  await expect(specimenBadge).toHaveText('1');
  await expect(specimenBadge).toHaveAttribute('aria-label', '1 esemplare associato');
});

test('inquadra con animazioni da controlli, tastiera e ricerca', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  const zoom = async () => (await viewportTransform(page)).zoom;
  const fitted = await zoom();
  expect(fitted).toBeLessThan(0.5);

  await page.getByRole('button', { name: 'Ingrandisci' }).click();
  await expect.poll(zoom).toBeGreaterThan(fitted * 1.3);
  await page.getByRole('button', { name: 'Adatta alla vista' }).click();
  await expect.poll(zoom).toBeCloseTo(fitted, 3);

  await page.keyboard.press('+');
  await expect.poll(zoom).toBeGreaterThan(fitted * 1.3);
  await page.keyboard.press('f');
  await expect.poll(zoom).toBeCloseTo(fitted, 3);

  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix decidua');
  await page.getByRole('button', { name: /^Larix decidua specie/ }).click();
  await expect.poll(zoom).toBeCloseTo(1.35, 2);
  // The eased flight is within a hair of its target a few frames before it lands.
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  const canvas = await page.locator('.tree-canvas').boundingBox();
  const card = await page.locator('article[aria-label="Larix decidua"]').boundingBox();
  // Centred in the part of the canvas the inspector leaves visible.
  expect(Math.abs(card!.x + card!.width / 2 - (canvas!.width - 364) / 2)).toBeLessThan(40);

  // Clicking another card selects it without moving the view.
  const framed = await viewportTransform(page);
  await page.locator('article[aria-label="Juniperus communis"]').click();
  await expect(
    page.locator('.inspector').getByRole('heading', { name: 'Juniperus communis', exact: true })
  ).toBeVisible();
  await page.waitForTimeout(800);
  expect(await viewportTransform(page)).toEqual(framed);
});

/** One animation frame of a structural transition, as the canvas painted it. */
interface TransitionFrame {
  veil: number;
  zoom: number;
  detailed: boolean;
  unmeasured: number;
  edges: number;
}

test('un cambio di aspetto vela l’albero finché il nuovo non è disegnato, poi lo inquadra', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  const veil = page.locator('.canvas-veil');
  await expect.poll(() => veil.evaluate((element) => Number(getComputedStyle(element).opacity))).toBe(0);
  const before = (await viewportTransform(page)).zoom;

  // Every frame from the click on: the veil, the zoom, and the new cards and branches.
  await page.evaluate(() => {
    const sampler = { done: false, frames: [] as TransitionFrame[] };
    (window as unknown as { sampler: typeof sampler }).sampler = sampler;
    const veil = document.querySelector('.canvas-veil')!;
    const viewport = document.querySelector('.react-flow__viewport')!;
    const sample = () => {
      sampler.frames.push({
        veil: Number(getComputedStyle(veil).opacity),
        zoom: new DOMMatrixReadOnly(getComputedStyle(viewport).transform).m11,
        detailed: document.querySelector('.taxon-node--detailed') !== null,
        // React Flow keeps a node hidden until it has measured it.
        unmeasured: [...document.querySelectorAll<HTMLElement>('.react-flow__node')].filter(
          (node) => node.style.visibility === 'hidden'
        ).length,
        edges: document.querySelectorAll('.react-flow__edge').length
      });
      if (!sampler.done) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect
    .poll(() => viewportTransform(page).then(({ zoom }) => zoom), { timeout: 10_000 })
    .toBeLessThan(before / 2);
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  const frames = await page.evaluate(() => {
    const { sampler } = window as unknown as { sampler: { done: boolean; frames: TransitionFrame[] } };
    sampler.done = true;
    return sampler.frames;
  });

  // The old tree dissolves into the veil, and the new one arrives under it, at the old view.
  expect(Math.max(...frames.map((frame) => frame.veil))).toBeGreaterThanOrEqual(0.5);
  const arrived = frames.findIndex((frame) => frame.detailed);
  expect(frames[arrived].veil).toBeGreaterThan(0.9);
  expect(frames[arrived].zoom).toBeCloseTo(before, 4);
  // The veil lifts over a drawn tree, then the view re-frames it.
  const lifted = frames.findIndex((frame, index) => index > arrived && frame.veil < 0.5);
  expect(frames[lifted]).toMatchObject({ detailed: true, unmeasured: 0 });
  expect(frames[lifted].edges).toBeGreaterThan(0);
  expect(frames.at(-1)!.veil).toBe(0);
});

test('comprimere un ramo lo tiene fermo mentre l’albero si riorganizza', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinaceae');
  await page.getByRole('button', { name: /^Pinaceae famiglia/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);

  const family = page.locator('article[aria-label="Pinaceae"]');
  const before = await family.boundingBox();
  // Each control names its taxon, and once collapsed, what it hides (Larix and Larix decidua).
  await expect(family.getByRole('button', { name: 'Comprimi ramo' })).toHaveAccessibleName('Comprimi ramo Pinaceae');
  await family.getByRole('button', { name: 'Comprimi ramo' }).click();
  await expect(family.getByRole('button', { name: 'Espandi ramo' })).toBeVisible();
  await expect(family.getByRole('button', { name: 'Espandi ramo' })).toHaveAccessibleName(
    'Espandi ramo Pinaceae, 2 taxa nascosti'
  );
  await expect(page.locator('article[aria-label="Larix decidua"]')).toHaveCount(0);
  await page.waitForTimeout(800);
  const after = await family.boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);

  // A collapsed branch keeps its control, so it can be expanded again.
  await family.getByRole('button', { name: 'Espandi ramo' }).click();
  await expect(family.getByRole('button', { name: 'Comprimi ramo' })).toBeVisible();
});

/**
 * Colours of a far tile, read from a screenshot of its card: in the middle of the
 * tile, and on its axis just inside the right edge, where a collapsed branch's
 * tile has its notch (`notch` world px deep at the given zoom).
 */
async function tileColours(card: import('@playwright/test').Locator, zoom: number, notch: number) {
  const box = (await card.boundingBox())!;
  const png = (await card.screenshot({ animations: 'disabled' })).toString('base64');
  return card.page().evaluate(
    async ({ png, box, inset }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const scale = image.width / box.width;
      const at = (x: number) => [
        ...context.getImageData(Math.round(x * scale), Math.round((box.height / 2) * scale), 1, 1).data.slice(0, 3)
      ];
      return { body: at(box.width * 0.3), edge: at(box.width - inset) };
    },
    { png, box, inset: Math.max(1.5, notch * zoom * 0.35) }
  );
}

const colourDistance = (a: number[], b: number[]) =>
  a.reduce((sum, value, index) => sum + Math.abs(value - b[index]), 0);

test('un ramo compresso ha il suo cuneo coi taxa nascosti, e da lontano una tessera con la tacca', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinaceae');
  await page.getByRole('button', { name: /^Pinaceae famiglia/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);

  const family = page.locator('article[aria-label="Pinaceae"]');
  const leaf = page.locator('article[aria-label="Taxaceae"]');
  const marker = page.locator('.react-flow__node-phylla').filter({ has: family }).locator('.collapsed-marker');
  // Expanded, and a genuine leaf, have none.
  await expect(page.locator('.collapsed-marker')).toHaveCount(0);
  await family.getByRole('button', { name: 'Comprimi ramo' }).click();
  await expect(family.getByRole('button', { name: 'Espandi ramo' })).toBeVisible();

  // The wedge and the count of what it hides, outside the card and its box: the
  // button already says the count, so assistive technology skips it.
  await expect(marker).toBeVisible();
  await expect(marker).toHaveText('+2');
  await expect(marker).toHaveAttribute('aria-hidden', 'true');
  await expect(family).toHaveAttribute('data-collapsed', 'true');
  await expect(leaf).not.toHaveAttribute('data-collapsed');
  await expect(page.locator('.collapsed-marker')).toHaveCount(1);
  await expect(family).toHaveCSS('width', '148px');
  // So does the inspector, where the fork would be described.
  await expect(page.locator('.inspector .detail-list .fork-status > span')).toHaveText([
    'Ramo compresso · 2 taxa nascosti'
  ]);

  // It starts at the card's right border, where its branches would, on their axis,
  // stays narrower than the corridor margin (36 world px in compact), and no
  // branch crosses it.
  await page.waitForTimeout(800);
  const placed = await marker.evaluate((element) => {
    const zoom = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform)
      .m11;
    const card = element.parentElement!.querySelector('article')!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const wedge = element.querySelector('svg')!.getBoundingClientRect();
    const crossings = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].filter((path) => {
      const matrix = path.getScreenCTM()!;
      const length = path.getTotalLength();
      for (let along = 0; along <= length; along += 2) {
        const point = path.getPointAtLength(along).matrixTransform(matrix);
        if (point.x > box.left && point.x < box.right && point.y > box.top && point.y < box.bottom) return true;
      }
      return false;
    }).length;
    return {
      gap: Math.abs(wedge.left - card.right) / zoom,
      axis: Math.abs(wedge.top + wedge.height / 2 - (card.top + card.height / 2)) / zoom,
      width: box.width / zoom,
      crossings
    };
  });
  expect(placed.gap).toBeLessThan(0.5);
  expect(placed.axis).toBeLessThan(0.5);
  expect(placed.width).toBeLessThan(36);
  expect(placed.crossings).toBe(0);

  // From afar the count cannot be read and the wedge is a speck: the tile carries
  // it, with a notch where Taxaceae's, a genuine leaf, is solid. With nothing
  // selected, both tiles show their rank colour.
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-focus');
  for (let step = 1; step <= 5; step += 1) {
    await page.keyboard.press('-');
    await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35 / 1.4 ** step, 2);
  }
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  const zoom = (await viewportTransform(page)).zoom;
  await expect(marker.locator('.collapsed-marker__count')).toHaveCSS('opacity', '0');
  await expect
    .poll(async () => {
      const [collapsed, genuine] = [await tileColours(family, zoom, 28), await tileColours(leaf, zoom, 28)];
      return {
        notch: colourDistance(collapsed.body, collapsed.edge) > 90,
        solid: colourDistance(genuine.body, genuine.edge) < 12,
        sameTile: colourDistance(collapsed.body, genuine.body) < 12
      };
    })
    .toEqual({ notch: true, solid: true, sameTile: true });

  // The fitted landing view after a reload, which keeps the branch collapsed.
  await page.reload();
  await waitForPoster(page);
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  await expect(family).toHaveAttribute('data-collapsed', 'true');
  await expect(marker).toHaveText('+2');
});

/** Where the coverage marks sit on screen, with their dots, and the arms of the fork they hang from. */
async function coverageMarks(page: import('@playwright/test').Page) {
  return page.locator('.coverage-mark').evaluateAll((marks) =>
    marks.map((mark) => {
      const dots = [...mark.querySelectorAll('circle')].map((dot) => dot.getBoundingClientRect());
      const path = mark.parentElement!.querySelector<SVGPathElement>('.react-flow__edge-path')!;
      return {
        parent: mark.getAttribute('data-parent'),
        lone: mark.hasAttribute('data-lone'),
        opacity: getComputedStyle(mark).opacity,
        fill: getComputedStyle(mark).fill,
        dots: dots.map((dot) => ({ x: dot.x + dot.width / 2, y: dot.y + dot.height / 2, radius: dot.width / 2 })),
        arm: { d: path.getAttribute('d') ?? '', box: path.getBoundingClientRect(), dash: path.style.strokeDasharray }
      };
    })
  );
}

test('un gruppo con altri membri fuori dal poster continua la sua barra in tre punti', async ({
  page,
  browserName
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  const partial = (status: string) =>
    Object.entries(BRANCH_SUPPORT.coverage)
      .filter(([, coverage]) => coverage.status === status)
      .map(([id]) => id);
  const rosales = 'legacy-0203';
  expect(partial('partial')).toContain(rosales);

  // The fitted overview draws every mark, one per partial parent, too fine to show there.
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  const all = await coverageMarks(page);
  expect(all.map((mark) => mark.parent).sort()).toEqual(partial('partial').sort());
  expect(all.filter((mark) => !mark.lone)).toHaveLength(29);
  expect(new Set(all.map((mark) => mark.opacity))).toEqual(new Set(['0']));

  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Rosales');
  await page.getByRole('button', { name: /^Rosales ordine/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  // The Inspector gives the numbers, in Open Tree's taxonomy.
  await expect(page.locator('.inspector .detail-list [data-verdict="coverage"] > span')).toHaveText([
    'Nel poster 3 delle 9\u00a0famiglie che la tassonomia di Open Tree attribuisce a Rosales',
    'Tra i mancanti: Rhamnaceae, Ulmaceae, Cannabaceae, Elaeagnaceae e Dirachmaceae'
  ]);
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-focus');

  // Rosales' mark: three dots in a column on its fork's bar, below the lowest arm,
  // which meets the bar in a T. The dots keep their on-screen size (radius 1.1
  // px at zoom 1, grown as √zoom above it, like the strokes), never dashed.
  const mark = page.locator(`.coverage-mark[data-parent="${rosales}"]`);
  await expect(mark).toHaveCSS('opacity', '1');
  await expect(mark.locator('circle')).toHaveCount(3);
  const [rosalesMark] = (await coverageMarks(page)).filter((entry) => entry.parent === rosales);
  const { zoom } = await viewportTransform(page);
  const k = 1 / Math.sqrt(1.4);
  for (const dot of rosalesMark.dots) {
    expect(dot.radius).toBeCloseTo(1.1 * k * zoom, 1);
    expect(Math.abs(dot.x - rosalesMark.arm.box.left)).toBeLessThan(1.5);
  }
  const pitches = rosalesMark.dots.slice(1).map((dot, index) => dot.y - rosalesMark.dots[index].y);
  for (const pitch of pitches) expect(pitch).toBeCloseTo(3.5 * k * zoom, 0);
  expect(rosalesMark.dots[0].y).toBeGreaterThan(rosalesMark.arm.box.bottom);
  expect(rosalesMark.dots[0].y - rosalesMark.arm.box.bottom).toBeLessThan(4 * k * zoom);
  expect(rosalesMark.arm.d).not.toContain('Q');
  expect(rosalesMark.arm.dash).toBe('');
  // A group the poster shows whole, or cannot measure, has none.
  for (const id of [...partial('complete'), ...partial('unknown')]) {
    await expect(page.locator(`.coverage-mark[data-parent="${id}"]`)).toHaveCount(0);
  }

  // Around a selection it steps back with the branch that carries it, the bar it continues.
  const fillOf = () => mark.evaluate((element) => getComputedStyle(element).fill);
  // The token itself, since the fill eases between states.
  const plain = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--canvas-coverage)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  await expect.poll(fillOf).toBe(plain);
  // Moraceae hangs from Rosales' lowest arm, which carries the mark: it stays on the selection's path.
  const carrier = page.locator('.react-flow__edge').filter({ has: mark });
  await page.locator('article[aria-label="Moraceae"]').click();
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-focus', 'on');
  await expect(carrier).toHaveClass(/is-lineage/);
  await expect.poll(fillOf).toBe(plain);
  // Rosaceae, on the other arm, leaves it with the rest of the tree.
  await page.locator('article[aria-label="Rosaceae"]').click();
  await expect(carrier).not.toHaveClass(/is-lineage/);
  await expect.poll(fillOf).not.toBe(plain);
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await expect.poll(fillOf).toBe(plain);

  // A lone child's mark only from about zoom 0.6 up; a fork's down to the overview.
  const opacities = async (lone: boolean) =>
    new Set((await coverageMarks(page)).filter((entry) => entry.lone === lone).map((entry) => entry.opacity));
  for (const [steps, lone] of [
    [2, '1'],
    [3, '0']
  ] as const) {
    while ((await viewportTransform(page)).zoom > 1.35 / 1.4 ** steps + 0.01) {
      await page.keyboard.press('-');
      await expect.poll(async () => (await viewportTransform(page)).zoom).toBeLessThan(1.36);
      await page.waitForTimeout(300);
    }
    await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35 / 1.4 ** steps, 2);
    await expect.poll(() => opacities(true)).toEqual(new Set([lone]));
    await expect.poll(() => opacities(false)).toEqual(new Set(['1']));
  }

  if (browserName === 'chromium') {
    // Forced colours: the text colour, as the branches.
    await page.emulateMedia({ forcedColors: 'active' });
    const canvasText = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.forcedColorAdjust = 'none';
      probe.style.color = 'CanvasText';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    await expect.poll(fillOf).toBe(canvasText);
  }
});

test('un filtro di rango dice quanti taxa lascia fuori, e se non resta nulla lo dice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await expect(page.locator('.filter-cue')).toHaveCount(0);
  await openSearch(page);
  const chips = page.getByRole('region', { name: 'Filtra per rango' });
  await chips.getByRole('button', { name: 'FAMIGLIA', exact: true }).click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });

  // Every card with children the filter hides, beside the card: families with their
  // genera, and clades whose orders without a family hang from anonymous clades.
  const cueOf = (name: string) =>
    page
      .locator('.react-flow__node-phylla')
      .filter({ has: page.locator(`article[aria-label="${name}"]`) })
      .locator('.filter-cue');
  await expect.poll(() => page.locator('.filter-cue').count()).toBeGreaterThan(40);
  await expect(cueOf('Lauraceae')).toHaveText('+1');
  // A no-break space keeps the count with its noun, as in the Inspector's line. The
  // count is of the branches the card would have (its hidden children, through
  // anonymous clades), not of the taxa below them, which only a collapsed wedge counts.
  await expect(cueOf('Lauraceae')).toHaveAttribute('aria-label', '1\u00a0ramo nascosto dai filtri');
  await expect(cueOf('Cupressaceae')).toHaveAttribute('aria-label', '2\u00a0rami nascosti dai filtri');
  await expect(cueOf('magnoliidi')).toHaveText('+3');
  await expect(cueOf('Pinopsida')).toHaveCount(0);
  // From afar the cues are not drawn, so the legend does not key them.
  const legend = page.getByRole('list', { name: 'Legenda del cladogramma' });
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  await expect(cueOf('Lauraceae')).toHaveCSS('opacity', '0');
  await expect(legend.locator('.cladogram-legend__filtered')).toHaveCount(0);

  // Every cue just past its card's rank band, so no band edge runs through it,
  // and on no branch or coverage mark.
  const cuePlacement = () =>
    page.locator('.filter-cue').evaluateAll((cues) => {
      const bands = [...document.querySelectorAll('.rank-band')].map((band) => band.getBoundingClientRect());
      const paths = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')];
      const dots = [...document.querySelectorAll('.coverage-mark circle')].map((dot) => dot.getBoundingClientRect());
      const meets = (a: DOMRect, b: DOMRect) =>
        a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return cues.flatMap((cue) => {
        const box = cue.getBoundingClientRect();
        const name = cue.parentElement!.querySelector('article')!.getAttribute('aria-label');
        const edges = bands.flatMap((band) => [band.left, band.right]).filter((x) => x > box.left && x < box.right);
        // A branch's stroke, at its width, anywhere under the cue.
        const branches = paths.filter((path) => {
          const toPath = path.getScreenCTM()!.inverse();
          for (let x = box.left; x <= box.right; x += 1) {
            for (let y = box.top; y <= box.bottom; y += 1) {
              if (path.isPointInStroke(new DOMPoint(x, y).matrixTransform(toPath))) return true;
            }
          }
          return false;
        }).length;
        const marks = dots.filter((dot) => meets(dot, box)).length;
        return edges.length || branches || marks ? [{ name, edges: edges.length, branches, marks }] : [];
      });
    });
  expect(await cuePlacement()).toEqual([]);

  // Past the band, above the card's branch axis, narrower than the corridor
  // margin, and no branch crosses it, close up too.
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Lauraceae');
  await page.getByRole('button', { name: /^Lauraceae famiglia/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  // The Inspector says it in the same words, and the legend keys the cue.
  await expect(page.locator('.inspector .detail-list .fork-status > span')).toHaveText([
    '1\u00a0ramo nascosto dai filtri'
  ]);
  await expect(legend.locator('.cladogram-legend__filtered')).toHaveText('+NRami nascosti dai filtri');
  await expect(legend.getByRole('listitem').filter({ hasText: 'Ramo compresso' })).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(await cuePlacement()).toEqual([]);
  for (const name of ['Lauraceae', 'Araceae']) {
    const placed = await cueOf(name).evaluate((element) => {
      const zoom = new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform)
        .m11;
      const card = element.parentElement!.querySelector('article')!.getBoundingClientRect();
      const band = [...document.querySelectorAll('.rank-band')]
        .map((candidate) => candidate.getBoundingClientRect())
        .find((candidate) => candidate.left <= card.left && card.right <= candidate.right)!;
      const box = element.getBoundingClientRect();
      return {
        pastBand: (box.left - band.right) / zoom,
        aboveAxis: (card.top + card.height / 2 - box.bottom) / zoom,
        width: box.width / zoom
      };
    });
    expect(placed.pastBand, name).toBeGreaterThanOrEqual(-0.5);
    expect(placed.pastBand, name).toBeLessThan(1);
    expect(placed.aboveAxis, name).toBeGreaterThan(2);
    // The first junction lane is 36 world px past the band.
    expect(placed.width, name).toBeLessThan(30);
  }

  // Collapsed, a card says what the collapse hides instead: every taxon below it.
  const lauraceae = page.locator('article[aria-label="Lauraceae"]');
  await lauraceae.getByRole('button', { name: 'Comprimi ramo' }).click();
  await expect(lauraceae.getByRole('button', { name: 'Espandi ramo' })).toBeVisible();
  await expect(cueOf('Lauraceae')).toHaveCount(0);
  await expect(
    page.locator('.react-flow__node-phylla').filter({ has: lauraceae }).locator('.collapsed-marker')
  ).toHaveText('+2');
  await expect(legend.locator('.cladogram-legend__collapsed')).toHaveText('+NRamo compresso: taxa nascosti');
  await lauraceae.getByRole('button', { name: 'Espandi ramo' }).click();
  await expect(cueOf('Lauraceae')).toHaveText('+1');
  await expect(legend.locator('.cladogram-legend__collapsed')).toHaveCount(0);

  // A rank no taxon holds leaves nothing to draw: the canvas says so, and offers the way back.
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await openSearch(page);
  await chips.getByRole('button', { name: 'SOTTOGENERE', exact: true }).click();
  const empty = page.getByRole('status').filter({ hasText: 'Nessun taxon di rango sottogenere nel poster.' });
  await expect(empty).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.taxon-node')).toHaveCount(0);
  await empty.getByRole('button', { name: 'Mostra tutti i ranghi' }).click();
  await waitForPoster(page);
  await expect(empty).toHaveCount(0);
  await expect(page.locator('.filter-cue')).toHaveCount(0);
  await expect(chips.getByRole('button', { name: 'Tutti', exact: true })).toHaveClass(/is-active/);

  // A rank whose taxa all sit in collapsed branches has them all the same: the
  // canvas says where they are, and expands them under the filter. Every class is a gymnosperm.
  const gymnosperms = page.locator('article[aria-label="Gimnosperme"] .node-collapse');
  await page.evaluate(() =>
    document.querySelector<HTMLButtonElement>('article[aria-label="Gimnosperme"] .node-collapse')!.click()
  );
  await expect(gymnosperms).toHaveAttribute('aria-label', /^Espandi ramo Gimnosperme, /);
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#search-drawer')).toBeVisible();
  await chips.getByRole('button', { name: 'CLASSE', exact: true }).click();
  const collapsed = page
    .getByRole('status')
    .filter({ hasText: 'I taxa di rango classe sono tutti nei rami compressi.' });
  await expect(collapsed).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.taxon-node')).toHaveCount(0);
  await expect(page.getByText('Nessun taxon di rango classe nel poster.')).toHaveCount(0);
  await expect(collapsed.getByRole('button', { name: 'Mostra tutti i ranghi' })).toBeVisible();
  await collapsed.getByRole('button', { name: 'Espandi tutto' }).click();
  await expect(collapsed).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(chips.getByRole('button', { name: 'CLASSE', exact: true })).toHaveClass(/is-active/);
  for (const name of ['Cycadopsida', 'Ginkgoopsida', 'Pinopsida', 'Gnetopsida']) {
    await expect(page.locator(`article[aria-label="${name}"]`), name).toHaveCount(1);
  }
  // Framed whole, not left at the scale of the whole tree the empty view kept.
  await expect.poll(async () => (await viewportTransform(page)).zoom, { timeout: 5_000 }).toBeGreaterThan(0.3);
  for (const name of ['Cycadopsida', 'Gnetopsida']) {
    await expect(page.locator(`article[aria-label="${name}"]`), name).toBeInViewport();
  }
  await expect(gymnosperms).toHaveAttribute('aria-label', 'Comprimi ramo Gimnosperme');
});

/** One animation frame of a relayout that keeps the view, as the canvas painted it. */
interface MorphFrame {
  motion: string | null;
  /** Nodes React Flow has mounted, and node wrappers gliding with a transform transition. */
  nodes: number;
  gliding: number;
  /** Each drawn branch: its path, how opaque it is painted, and whether an end is off its own card. */
  branches: Record<string, { d: string; opacity: number; detached: boolean }>;
}

/**
 * Records every animation frame from now on; the returned function stops and
 * hands them over. A branch is matched to its cards through React Flow's label
 * ("Edge from X to Y") and its ends are read on screen, where the cards may be
 * gliding: it leaves its parent's right border and reaches its child's left
 * border, or a junction's lane point, at mid height. Without `branches`, only the
 * motion, the mounted nodes and the gliding ones are read.
 */
async function recordFrames(page: import('@playwright/test').Page, { branches = true } = {}) {
  await page.evaluate((withBranches) => {
    const recorder = { done: false, frames: [] as MorphFrame[] };
    (window as unknown as { recorder: typeof recorder }).recorder = recorder;
    const box = (id: string) => {
      const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!node) return null;
      const rect = node.getBoundingClientRect();
      const junction = node.querySelector('.branch-node') !== null;
      return { entry: junction ? rect.right : rect.left, exit: rect.right, middle: rect.top + rect.height / 2 };
    };
    const sample = () => {
      if (recorder.done) return;
      const layer = Number(getComputedStyle(document.querySelector('.react-flow__edges')!).opacity);
      const drawn: MorphFrame['branches'] = {};
      for (const group of withBranches ? document.querySelectorAll('.react-flow__edge') : []) {
        const path = group.querySelector<SVGPathElement>('.react-flow__edge-path');
        const [, source, target] = /^Edge from (.+) to (.+)$/.exec(group.getAttribute('aria-label') ?? '') ?? [];
        const [from, to] = [source && box(source), target && box(target)];
        const matrix = path?.getScreenCTM();
        if (!path || !from || !to || !matrix) continue;
        const start = path.getPointAtLength(0).matrixTransform(matrix);
        const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
        drawn[group.getAttribute('data-id')!] = {
          d: path.getAttribute('d') ?? '',
          opacity: layer * Number(getComputedStyle(group).opacity),
          detached:
            Math.hypot(start.x - from.exit, start.y - from.middle) > 3 ||
            Math.hypot(end.x - to.entry, end.y - to.middle) > 3
        };
      }
      recorder.frames.push({
        motion: document.querySelector('.tree-canvas')!.getAttribute('data-motion'),
        nodes: document.querySelectorAll('.react-flow__node').length,
        gliding: document
          .getAnimations()
          .filter(
            (animation) =>
              animation instanceof CSSTransition &&
              animation.transitionProperty === 'transform' &&
              (animation.effect as KeyframeEffect | null)?.target?.classList.contains('react-flow__node')
          ).length,
        branches: drawn
      });
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, branches);
  return () =>
    page.evaluate(() => {
      const { recorder } = window as unknown as { recorder: { done: boolean; frames: MorphFrame[] } };
      recorder.done = true;
      return recorder.frames;
    });
}

/** The path of each branch React Flow draws now, by id. */
async function drawnBranches(page: import('@playwright/test').Page) {
  return page
    .locator('.react-flow__edge')
    .evaluateAll((groups) =>
      Object.fromEntries(
        groups.map((group) => [
          group.getAttribute('data-id')!,
          group.querySelector('.react-flow__edge-path')!.getAttribute('d')!
        ])
      )
    );
}

/** A taxon found by search and framed at 1.35, with nothing selected. */
async function frameTaxon(page: import('@playwright/test').Page, name: string, rank: string) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill(name);
  await page.getByRole('button', { name: new RegExp(`^${name} ${rank}`) }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
}

/** Pinaceae framed at 1.35, with nothing selected: Cupressales and its sister clades are in view. */
const frameConifers = (page: import('@playwright/test').Page) => frameTaxon(page, 'Pinaceae', 'famiglia');

/**
 * Collapses or expands a card's branch and records every frame until a recorded
 * one shows the morph over, with the branches drawn before and after.
 */
async function toggleRecorded(
  page: import('@playwright/test').Page,
  card: import('@playwright/test').Locator,
  action: string
) {
  const before = await drawnBranches(page);
  const stop = await recordFrames(page);
  await card.getByRole('button', { name: action }).click();
  await page.waitForFunction(() => {
    const { frames } = (window as unknown as { recorder: { frames: MorphFrame[] } }).recorder;
    const start = frames.findIndex((frame) => frame.motion === 'morphing');
    return start >= 0 && frames.slice(start).some((frame) => frame.motion === null);
  });
  const frames = await stop();
  return { before, frames, after: await drawnBranches(page) };
}

/**
 * No frame paints a branch off its cards, while they glide or after, and the
 * branches drawn the same before and after never blink. Returns those.
 */
function expectBranchesOnCards(frames: MorphFrame[], before: Record<string, string>, after: Record<string, string>) {
  const offCards = frames.flatMap((frame) =>
    Object.entries(frame.branches).filter(([, branch]) => branch.detached && branch.opacity > 0.05)
  );
  expect(offCards).toEqual([]);
  const still = Object.keys(after).filter((id) => before[id] === after[id]);
  expect(still.length).toBeGreaterThan(0);
  expect(frames.flatMap((frame) => still.filter((id) => (frame.branches[id]?.opacity ?? 1) < 0.99))).toEqual([]);
  return still;
}

test('comprimere un ramo non rimonta l’albero e non stacca né spegne i rami che restano', async ({ page }) => {
  await frameConifers(page);
  // Araucariales: Cupressales and its clade, below it in view, glide up.
  const order = page.locator('article[aria-label="Araucariales"]');
  for (const action of ['Comprimi ramo', 'Espandi ramo']) {
    const { before, frames, after } = await toggleRecorded(page, order, action);

    // React Flow keeps its measure of the cards: it mounts only those on screen,
    // never the whole tree again.
    expect(Math.max(...frames.map((frame) => frame.nodes))).toBeLessThan(100);
    // While the cards glide, no branch is painted off them: the ones that move
    // are hidden until they land, and the ones between cards that stay put never blink.
    expectBranchesOnCards(frames, before, after);
    const morph = frames.filter((frame) => frame.motion === 'morphing');
    expect(morph.some((frame) => Object.values(frame.branches).some((branch) => branch.opacity === 0))).toBe(true);
    // Then every branch fades back in.
    await expect
      .poll(() =>
        page
          .locator('.react-flow__edge')
          .evaluateAll((groups) => groups.every((group) => getComputedStyle(group).opacity === '1'))
      )
      .toBe(true);
  }
});

test('una colonna che si stringe o si allarga non spegne i rami che la raggiungono', async ({ page }) => {
  // Dracaena holds the longest species name: collapsed, the whole species column
  // narrows, and every species card with it, each in its place.
  await frameTaxon(page, 'Dracaena', 'genere');
  const genus = page.locator('article[aria-label="Dracaena"]');
  const cards = () =>
    page
      .locator('.react-flow__node')
      .evaluateAll((nodes) =>
        Object.fromEntries(nodes.map((node) => [node.getAttribute('data-id')!, (node as HTMLElement).offsetWidth]))
      );
  const targets = () =>
    page
      .locator('.react-flow__edge')
      .evaluateAll((groups) =>
        Object.fromEntries(
          groups.map((group) => [
            group.getAttribute('data-id')!,
            /^Edge from .+ to (.+)$/.exec(group.getAttribute('aria-label') ?? '')?.[1] ?? ''
          ])
        )
      );
  for (const action of ['Comprimi ramo', 'Espandi ramo']) {
    const widths = await cards();
    const { before, frames, after } = await toggleRecorded(page, genus, action);
    const [widthsAfter, targetOf] = await Promise.all([cards(), targets()]);

    const still = expectBranchesOnCards(frames, before, after);
    // Not vacuous: some of the branches that stay drawn reach a card that changed width.
    const resized = still.filter((id) => {
      const width = widths[targetOf[id]];
      return width !== undefined && widthsAfter[targetOf[id]] !== width;
    });
    expect(resized.length).toBeGreaterThan(0);
  }
});

test.describe('movimento ridotto', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('un cambio di aspetto non fa scivolare le schede lontano dai rami', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForPoster(page);
    const stop = await recordFrames(page, { branches: false });
    await page.getByRole('button', { name: 'Dettagliati', exact: true }).click();
    await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
    await expect.poll(() => page.locator('.taxon-node--detailed').count()).toBeGreaterThan(200);
    await page.waitForTimeout(200);
    const frames = await stop();
    // Cards jump to their places with their branches: no node wrapper transitions.
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.filter((frame) => frame.gliding > 0)).toEqual([]);
  });

  test('comprimere un ramo non nasconde i rami: le schede saltano con loro', async ({ page }) => {
    await frameConifers(page);
    const order = page.locator('article[aria-label="Cupressales"]');
    const [before, branchesBefore] = await Promise.all([order.boundingBox(), drawnBranches(page)]);
    const stop = await recordFrames(page);
    await order.getByRole('button', { name: 'Comprimi ramo' }).click();
    await expect(order.getByRole('button', { name: 'Espandi ramo' })).toBeVisible();
    await expect.poll(async () => JSON.stringify(await drawnBranches(page))).not.toBe(JSON.stringify(branchesBefore));
    await page.waitForTimeout(700);
    const frames = await stop();

    // No morph: nothing glides, no branch is hidden, none is ever off its cards.
    expect(frames.filter((frame) => frame.motion !== null)).toEqual([]);
    expect(frames.filter((frame) => frame.gliding > 0)).toEqual([]);
    const branches = frames.flatMap((frame) => Object.values(frame.branches));
    expect(branches.length).toBeGreaterThan(0);
    expect(branches.filter((branch) => branch.opacity < 1 || branch.detached)).toEqual([]);
    // The toggled card still stays put.
    const after = await order.boundingBox();
    expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
    expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
  });
});

test('cercare un taxon dentro un ramo compresso lo espande e lo inquadra', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  const zoom = async () => (await viewportTransform(page)).zoom;
  await openSearch(page);
  const search = page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true });
  await search.fill('Pinaceae');
  await page.getByRole('button', { name: /^Pinaceae famiglia/ }).click();
  await expect.poll(zoom).toBeCloseTo(1.35, 2);
  const family = page.locator('article[aria-label="Pinaceae"]');
  await family.getByRole('button', { name: 'Comprimi ramo' }).click();
  await expect(page.locator('article[aria-label="Larix decidua"]')).toHaveCount(0);
  await expect.poll(() => savedCollapsedNames(page)).toEqual(['Pinaceae']);
  // Once the tree has re-formed around Pinaceae, the whole poster.
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-motion');
  await page.keyboard.press('f');
  await expect.poll(zoom).toBeLessThan(0.5);

  await openSearch(page);
  await search.fill('Larix decidua');
  await page.getByRole('button', { name: /^Larix decidua specie/ }).click();
  await expect.poll(() => savedCollapsedNames(page)).toEqual([]);
  await expect.poll(zoom).toBeCloseTo(1.35, 2);
  const card = page.locator('article[aria-label="Larix decidua"]');
  await expect(page.locator('.react-flow__node.is-focused article[aria-label="Larix decidua"]')).toHaveCount(1);
  await expect.poll(() => inSafeArea(page, card)).toBe(true);
});

test('un taxon nascosto dal filtro di rango si mostra su richiesta', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page
    .getByRole('region', { name: 'Filtra per rango' })
    .getByRole('button', { name: 'GENERE', exact: true })
    .click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix');
  await page.getByRole('button', { name: /^Larix genere/ }).click();
  const inspector = page.locator('.inspector');
  await expect(inspector.getByRole('heading', { name: 'Larix', exact: true })).toBeVisible();
  const card = page.locator('article[aria-label="Larix decidua"]');
  await expect(card).toHaveCount(0);

  // A species is not drawn under GENERE: the canvas says why, and offers to show it.
  await inspector
    .getByRole('list', { name: 'Figli di Larix nella collezione' })
    .getByRole('button', { name: /Larix decidua/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'Larix decidua', exact: true })).toBeVisible();
  const toast = page.locator('.toast').filter({ hasText: 'Larix decidua è nascosto dal filtro per rango.' });
  await expect(toast).toBeVisible();
  await expect(card).toHaveCount(0);
  await toast.getByRole('button', { name: 'Mostra nell’albero' }).click();
  await expect(toast).toHaveCount(0);
  await expect(page.locator('article[aria-label="Ginkgo biloba"]')).toHaveCount(1);
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  await expect(page.locator('.react-flow__node.is-focused article[aria-label="Larix decidua"]')).toHaveCount(1);
  await expect.poll(() => inSafeArea(page, card)).toBe(true);
});

test('passare sopra una scheda non la stacca dal suo ramo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinaceae');
  await page.getByRole('button', { name: /^Pinaceae famiglia/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  // Nothing selected, so the card shows its plain hover.
  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-focus');
  await expect(
    page.locator('.react-flow__node.is-lineage, .react-flow__node.is-focused, .react-flow__node.selected')
  ).toHaveCount(0);

  const family = page.locator('article[aria-label="Pinaceae"]');
  const look = () =>
    family.evaluate((card) => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--border-strong)';
      document.body.append(probe);
      const strong = getComputedStyle(probe).color;
      probe.remove();
      const style = getComputedStyle(card);
      const box = card.getBoundingClientRect();
      return {
        moving: card.getAnimations().length,
        strong,
        border: style.borderTopColor,
        stripe: style.borderLeftColor,
        shadow: style.boxShadow,
        // Unblurred shadows spreading outside the card: they would cover the arm that arrives there.
        rings: style.boxShadow.split(/,(?![^(]*\))/).filter((layer) => {
          const [, , blur, spread] = (layer.match(/-?[\d.]+px/g) ?? []).map(Number.parseFloat);
          return blur === 0 && spread > 0;
        }).length,
        left: box.left,
        top: box.top
      };
    });
  await expect.poll(async () => (await look()).moving).toBe(0);
  const idle = await look();
  expect(idle.border).not.toBe(idle.strong);

  await family.hover({ position: { x: 30, y: 12 } });
  await expect.poll(look).toMatchObject({ moving: 0, border: idle.strong });
  const hovered = await look();
  expect(hovered.shadow).not.toBe(idle.shadow);
  // The rank stripe the arm meets stays, nothing covers the arm, and the card does not lift off it.
  expect(hovered).toMatchObject({ stripe: idle.stripe, rings: 0, left: idle.left, top: idle.top });
});

test('la ricerca si usa da tastiera e il percorso porta agli antenati', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  await page.keyboard.press('/');
  await page.keyboard.type('pinaceae');
  await expect(page.locator('.search-result mark').first()).toHaveText(/pinaceae/i);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Pinaceae famiglia/ })).toBeFocused();
  await page.keyboard.press('Enter');

  const inspector = page.locator('.inspector');
  await expect(inspector.getByRole('heading', { name: 'Pinaceae', exact: true })).toBeVisible();
  await inspector.getByRole('button', { name: /Pinales/ }).click();
  await expect(inspector.getByRole('heading', { name: 'Pinales', exact: true })).toBeVisible();
  await expect(page.locator('.react-flow__node.is-focused')).toHaveCount(1);
  // Framing the whole tree brings every edge of the root-to-taxon path into view.
  await page.keyboard.press('f');
  await expect.poll(() => page.locator('.react-flow__edge.is-lineage').count()).toBeGreaterThan(3);
});

test('l’inspector dice che cosa verifica Open Tree e porta ai figli e agli altri figli', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // Branches and junctions carry the grouping they draw, as hooks for styles and tests.
  for (const stroke of ['solid', 'dashed']) {
    await expect.poll(() => page.locator(`.react-flow__edge g[data-stroke="${stroke}"]`).count()).toBeGreaterThan(0);
    await expect.poll(() => page.locator(`.branch-node[data-stroke="${stroke}"]`).count()).toBeGreaterThan(0);
  }

  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Pinopsida');
  await page.getByRole('button', { name: /^Pinopsida classe/ }).click();
  const inspector = page.locator('.inspector');
  await expect(inspector.getByRole('heading', { name: 'Pinopsida', exact: true })).toBeVisible();
  const details = inspector.locator('.detail-list');
  const relation = details.locator('[data-verdict="placement"] > span');
  const coverage = details.locator('[data-verdict="coverage"] > span');
  const provenance = details.locator('.verdict-provenance');
  // The grouping with Gnetopsida is supported, and its fork solid: that leads. Pinales moves in Open Tree's
  // synthetic tree, which the fork says in short. A no-break space keeps a count with its noun.
  await expect(relation).toHaveText([
    /^Raggruppamento con Gnetopsida sostenuto da 4\u00a0studi \(/,
    'Posizione incerta di Pinales per l’albero di sintesi di Open Tree'
  ]);
  // OTT's Pinopsida has no children that count: no numbers.
  await expect(coverage).toHaveCount(0);
  await expect(provenance).toHaveText('Open Tree · albero di sintesi 16.1 · tassonomia 3.7 · verificato il 30/09/2026');
  // A quiet footnote to the verdicts: smaller and lighter than the values above it.
  const footnote = await provenance.evaluate((element) => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--text-secondary)';
    element.append(probe);
    const token = getComputedStyle(probe).color;
    probe.remove();
    const style = getComputedStyle(element);
    return { fontSize: style.fontSize, colour: style.color, token };
  });
  expect(footnote).toEqual({ fontSize: '11.5px', colour: footnote.token, token: expect.any(String) });
  await expect(relation.first()).toHaveCSS('font-size', '12.5px');
  expect(await relation.first().evaluate((element) => getComputedStyle(element).color)).not.toBe(footnote.colour);
  await expect(details).toContainText(/Relazione\s*Raggruppamento con Gnetopsida/);
  await expect(details).toContainText(/Tipo\s*Taxon/);
  await expect(details.locator('.fork-status')).toHaveCount(0);
  await expect(inspector.locator('.lineage-list [aria-current="location"]')).toContainText('Pinopsida');
  const children = inspector.getByRole('list', { name: 'Figli di Pinopsida nella collezione' });
  await expect(children.getByRole('button')).toHaveText([/Pinales$/, /Araucariales$/, /Cupressales$/]);
  const sisters = inspector.getByRole('list', { name: 'Altri figli di Gimnosperme' });
  await expect(sisters.getByRole('button')).toHaveText([/Cycadopsida$/, /Ginkgoopsida$/, /Gnetopsida$/]);

  // A child opens in the inspector and in the tree, as an ancestor of the path does.
  // Cupressales pairs with Araucariales, as six studies find; all its families are in the poster.
  await children.getByRole('button', { name: /Cupressales/ }).click();
  await expect(inspector.getByRole('heading', { name: 'Cupressales', exact: true })).toBeVisible();
  await expect(page.locator('.react-flow__node.is-focused article[aria-label="Cupressales"]')).toHaveCount(1);
  await expect(relation).toHaveText([/^Raggruppamento con Araucariales sostenuto da 6\u00a0studi \(.+ e altri 3\)$/]);
  await expect(coverage).toHaveText([
    'Tutte le famiglie che la tassonomia di Open Tree attribuisce a Cupressales sono nel poster'
  ]);
  // Pinales stands beside that pair in the classification, which places it, and shows its coverage.
  await inspector
    .getByRole('list', { name: 'Altri figli di Pinopsida' })
    .getByRole('button', { name: /Pinales/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'Pinales', exact: true })).toBeVisible();
  // Its own placement is the uncertain one: its arm is dashed, and its Inspector says where Open Tree puts it.
  await expect(relation).toHaveText([
    'Posizione incerta di Pinales: l’albero di sintesi di Open Tree lo colloca accanto ad Araucariales, Cupressales e Gnetopsida'
  ]);
  await expect(page.locator(`.react-flow__edge[data-id="${seedPlacementInto('Pinales')}"] g`).first()).toHaveAttribute(
    'data-placement',
    'uncertain'
  );
  await expect(coverage).toHaveText([
    'L’unica famiglia che la tassonomia di Open Tree attribuisce a Pinales è nel poster'
  ]);
  await expect(provenance).toHaveCount(1);

  // Gimnosperme sits at a given fork, the root of Spermatophyta, and shows its four
  // classes, by the rank on their cards (Open Tree files them as subclasses).
  await inspector.getByRole('button', { name: /Gimnosperme/ }).click();
  await expect(inspector.getByRole('heading', { name: 'Gimnosperme', exact: true })).toBeVisible();
  await expect(relation).toHaveText(['Posizione data dalla classificazione']);
  await expect(coverage).toHaveText([
    'Tutte le classi che la tassonomia di Open Tree attribuisce alle Gimnosperme sono nel poster'
  ]);
  await expect(page.locator('article[aria-label="Cycadopsida"]')).toHaveAttribute('data-rank', 'classe');
  await expect(details).toContainText(/Tipo\s*Clade/);
  await expect(
    inspector.getByRole('list', { name: 'Figli di Gimnosperme nella collezione' }).getByRole('button')
  ).toHaveCount(4);
});

test('l’inspector nomina gli studi di un raggruppamento contestato e le alternative di Open Tree', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  const inspector = page.locator('.inspector');
  const relation = inspector.locator('.detail-list [data-verdict="placement"] > span');
  const open = async (name: string, rank: string) => {
    await openSearch(page);
    await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill(name);
    await page.getByRole('button', { name: new RegExp(`^${name} ${rank}`) }).click();
    await expect(inspector.getByRole('heading', { name, exact: true })).toBeVisible();
  };

  // Eight studies against one: a solid fork, and the one that dissents named and linked.
  await open('Nymphaeales', 'ordine');
  await expect(relation).toHaveText([
    'Raggruppamento con il gruppo di Austrobaileyales e delle mesangiosperme sostenuto da 8\u00a0studi, contestato da 1\u00a0studio (Laurin-Lemay et al. 2012)'
  ]);
  const study = relation.getByRole('link', { name: 'Laurin-Lemay et al. 2012' });
  await expect(study).toHaveAttribute('href', 'https://tree.opentreeoflife.org/curator/study/view/pg_1242');
  await expect(study).toHaveAttribute('target', '_blank');
  await expect(study).toHaveAttribute('rel', 'noopener noreferrer');
  // Its arm out of that fork is solid.
  await expect(page.locator('.react-flow__edge[data-id="placement-legacy-0036"] g[data-stroke]')).toHaveAttribute(
    'data-stroke',
    'solid'
  );

  // An anonymous clade Open Tree contradicts: what it groups instead, by name.
  await open('Asparagales', 'ordine');
  await expect(relation).toHaveText(['L’albero di sintesi di Open Tree raggruppa invece Liliales con Asparagales']);
  // Counted as in APG IV: Hyacinthaceae and Laxmanniaceae are Asparagaceae, not missing families.
  const coverage = inspector.locator('.detail-list [data-verdict="coverage"] > span');
  // The count is of the families Open Tree's taxonomy gives Asparagales, and the missing ones are examples.
  await expect(coverage).toHaveText([
    'Nel poster 5 delle 14\u00a0famiglie che la tassonomia di Open Tree attribuisce ad Asparagales',
    'Tra i mancanti: Hypoxidaceae, Asteliaceae, Tecophilaeaceae, Boryaceae e Blandfordiaceae'
  ]);
  // Leeaceae is part of Vitaceae: Vitales is complete, and its branch carries no coverage mark.
  await open('Vitales', 'ordine');
  await expect(coverage).toHaveText([
    'L’unica famiglia che la tassonomia di Open Tree attribuisce a Vitales è nel poster'
  ]);
  await expect(page.locator('.coverage-mark[data-parent="legacy-0169"]')).toHaveCount(0);
  // Vitaceae below it still lacks tribes: its mark stays.
  await expect(page.locator('.coverage-mark[data-parent="legacy-0170"]')).toHaveCount(1);

  // Open Tree places the clade COM among the malvids: COM moves, so its own arm is dashed, while its fork with the
  // nitrogen-fixing clade keeps the stroke of its studies among the fabids.
  await open('clade COM', 'clade');
  await expect(page.locator('.react-flow__edge[data-id="placement-legacy-0178"] g')).toHaveAttribute(
    'data-placement',
    'uncertain'
  );
  await expect(page.locator('.react-flow__edge[data-id="placement-legacy-0178"] g[data-stroke]')).toHaveAttribute(
    'data-stroke',
    'solid'
  );
  // Where Open Tree puts it leads, with its article; the grouping's studies follow. Open Tree does not keep COM
  // together: it mixes its members with the malvid orders, not beside them.
  await expect(relation).toHaveText([
    'Posizione incerta del clade COM: l’albero di sintesi di Open Tree ne mescola i membri con Sapindales, Huerteales, Brassicales e Malvales',
    /^Raggruppamento con il clade azotofissatore sostenuto da 8\u00a0studi, contestato da 1\u00a0studio \(/
  ]);
  // A bystander is not blamed: Picramniales does not move, the clade it heads is solid, and COM is said to be in it.
  await open('Picramniales', 'ordine');
  await expect(relation).toHaveText([
    /^Raggruppamento con il gruppo di Sapindales, Huerteales e altri 2 sostenuto da 10\u00a0studi/,
    'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche il clade COM, di posizione incerta'
  ]);
  await expect(page.locator('.react-flow__edge[data-id="placement-legacy-0256"] g[data-stroke]')).toHaveAttribute(
    'data-stroke',
    'solid'
  );
  await expect(page.locator('.react-flow__edge[data-id="placement-legacy-0256"] g').first()).not.toHaveAttribute(
    'data-placement',
    'uncertain'
  );
  // What Open Tree groups instead holds in the wider tree too: not Santalales with Caryophyllales, which it splits
  // by the superrosids, as Santalales' own line says.
  await open('Santalales', 'ordine');
  await expect(relation).toHaveText([
    'L’albero di sintesi di Open Tree raggruppa invece Berberidopsidales con le asteridi, e colloca le superrosidi tra Santalales, Caryophyllales e le asteridi',
    'Posizione incerta di Santalales: l’albero di sintesi di Open Tree lo colloca accanto alle superrosidi',
    'Posizione incerta di Caryophyllales per l’albero di sintesi di Open Tree'
  ]);
  // The groupings the studies reject are not drawn: the rake says which, with the studies for and against.
  await open('Boraginales', 'ordine');
  await expect(relation.first()).toHaveText(
    'Gli studi respingono i raggruppamenti Boraginales + Gentianales + Vahliales + Solanales (1\u00a0studio a favore, 7 contro) e Boraginales + Gentianales (1\u00a0studio a favore, 7 contro), e non concordano su un’alternativa: il poster non ne disegna l’ordine'
  );
  // Crassula's species scattered among Kalanchoe's: Open Tree does not tell them apart, nothing is 'mixed'.
  await open('Kalanchoe', 'genere');
  await expect(relation).toHaveText([
    'Posizione data dalla classificazione',
    'Open Tree non separa Kalanchoe da Crassula'
  ]);

  // A rake: no order of divergence, inside the genus that gives only who belongs; its unplaced species cannot be
  // placed at all.
  await open('Crassula ovata', 'specie');
  await expect(relation).toHaveText(['Ordine di divergenza non noto', 'Appartenenza data dalla classificazione']);
  await open('Crassula undulatifolia', 'specie');
  await expect(relation).toHaveText(['Non collocabile nell’albero di Open Tree']);

  // A nested child: the one member that moves is named, never the whole clade.
  await open('Gunnerales', 'ordine');
  await expect(relation).toHaveText([
    'Posizione data dalla classificazione',
    'Posizione incerta di Dilleniales per l’albero di sintesi di Open Tree'
  ]);
  await open('Dilleniales', 'ordine');
  await expect(relation.first()).toHaveText(
    'Posizione incerta di Dilleniales: l’albero di sintesi di Open Tree lo colloca accanto a Gunnerales'
  );
  // A study with results both ways counts on neither side, named and linked apart.
  await open('Poales', 'ordine');
  await expect(relation).toHaveText([
    /^Incerto il raggruppamento con il gruppo di Commelinales e Zingiberales: contestato da 4\u00a0studi \(.+\), sostenuto da 3\u00a0studi$/,
    'Zuntini et al. 2024 ha risultati in entrambi i sensi'
  ]);
  await expect(relation.nth(1).getByRole('link', { name: 'Zuntini et al. 2024' })).toHaveAttribute(
    'href',
    'https://tree.opentreeoflife.org/curator/study/view/ot_2304'
  );
  // Species lists hold synonyms and hybrids: no numbers, no examples.
  await open('Solanum', 'genere');
  await expect(coverage).toHaveText(['Nel poster solo alcune specie di Solanum']);
  await open('Larix', 'genere');
  await expect(coverage).toHaveText(['Nel poster una sola specie di Larix']);
  // A hybrid shows its sign; left out of a count that is not shown, it is not mentioned.
  await open('Fragaria', 'genere');
  await expect(coverage).toHaveText(['Nel poster una sola specie di Fragaria']);
  await expect(page.locator('article[aria-label="Fragaria × ananassa"]')).toHaveCount(1);
  // Nothing counted because Open Tree files the pea in Pisum: the disagreement leads, with no '0 di 190'.
  await open('Lathyrus', 'genere');
  await expect(coverage).toHaveText(['Open Tree colloca Lathyrus oleraceus in Pisum, non in Lathyrus']);
  await open('Aroideae', 'sottofamiglia');
  await expect(coverage).toHaveText(['Open Tree colloca Philodendreae in Philodendroideae, non in Aroideae']);
  // A count is of what Open Tree's taxonomy gives the parent, and its missing members are examples.
  await open('Ebenaceae', 'famiglia');
  await expect(coverage).toHaveText([
    'Nel poster 1 dei 6\u00a0generi che la tassonomia di Open Tree attribuisce a Ebenaceae',
    'Tra i mancanti: Euclea, Lissocarpa, Royena, Maba e Tetraclis'
  ]);
  // Aquifoliales moves to Garryales, among the lamiids; Garryales is no bystander that moves.
  await open('Aquifoliales', 'ordine');
  await expect(relation).toHaveText([
    'Posizione incerta di Aquifoliales: l’albero di sintesi di Open Tree lo colloca accanto a Garryales'
  ]);
  // Garryales with the core lamiids holds Aquifoliales in Open Tree, which moves there too: the grouping keeps its
  // studies (one for, one against), and Aquifoliales is said to be in it.
  await open('Garryales', 'ordine');
  await expect(relation).toHaveText([
    /^Incerto il raggruppamento con Icacinales, Boraginales e altri 4: contestato da 1\u00a0studio \(Zanne et al\. 2013\), sostenuto da 1\u00a0studio$/,
    'L’albero di sintesi di Open Tree colloca in questo raggruppamento anche Aquifoliales, di posizione incerta'
  ]);
  // Every study against the groupings of Escalloniales draws one clade instead: said on a line of its own, never
  // 'non concordano'.
  await open('Escalloniales', 'ordine');
  await expect(relation.nth(0)).toHaveText(/: il poster non ne disegna l’ordine$/);
  await expect(relation.nth(1)).toHaveText(
    'Gli studi contrari raggruppano invece Bruniales, Apiales, Paracryphiales e Dipsacales, senza Escalloniales'
  );
});

test('un ramo compresso sta per i taxa accanto a cui Open Tree colloca un taxon incerto', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  const inspector = page.locator('.inspector');
  const relation = inspector.locator('.detail-list [data-verdict="placement"] > span');
  const metteniusalesArm = page.locator(`.react-flow__edge[data-id="${seedPlacementInto('Metteniusales')}"] g`).first();
  await expect(metteniusalesArm).toHaveAttribute('data-placement', 'uncertain');
  // Open Tree puts Metteniusales beside Asterales and the other campanulid orders: collapsed, the campanulids' card
  // stands for them, so the arm into Metteniusales stays dashed and its Inspector still says why.
  const campanulids = 'article[aria-label="euasteridi II (campanulidi)"] .node-collapse';
  await page.evaluate((selector) => document.querySelector<HTMLButtonElement>(selector)!.click(), campanulids);
  await expect(page.locator(campanulids)).toHaveAttribute(
    'aria-label',
    /^Espandi ramo euasteridi II \(campanulidi\), /
  );
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('article[aria-label="Asterales"]')).toHaveCount(0);
  await expect(metteniusalesArm).toHaveAttribute('data-placement', 'uncertain');
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Metteniusales');
  await page.getByRole('button', { name: /^Metteniusales ordine/ }).click();
  await expect(inspector.getByRole('heading', { name: 'Metteniusales', exact: true })).toBeVisible();
  await expect(relation).toHaveText([
    /^Posizione incerta di Metteniusales: l’albero di sintesi di Open Tree lo colloca accanto ad Asterales, /
  ]);
});

test('una specie da identificare non mostra mai il segnaposto dei dati', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  // Typing the name as the card shows it finds the species, and its result highlights all of it.
  const search = page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true });
  await search.fill('Spathiphyllum sp.');
  const result = page.getByRole('button', { name: /^Spathiphyllum sp\. specie/ });
  await expect(result).toBeVisible();
  await expect(result.locator('mark')).toHaveText('Spathiphyllum sp.');
  // The placeholder appears nowhere, so it finds nothing.
  await search.fill('???');
  await expect(page.locator('#search-results .search-result')).toHaveCount(0);
  await search.fill('Spathiphyllum');
  await result.click();
  const inspector = page.locator('.inspector');
  await expect(inspector.getByRole('heading', { name: 'Spathiphyllum sp.', exact: true })).toBeVisible();
  // The path ends at the taxon, named as its card and title name it; '???' is the data's placeholder.
  await expect(inspector.locator('.lineage-list [aria-current="location"]')).toContainText('Spathiphyllum sp.');
  await expect(inspector).not.toContainText('???');

  // The proposal names it, and the other species still to identify, the same way.
  await inspector.getByRole('button', { name: 'Proponi una nuova collocazione' }).click();
  const proposal = page.getByRole('dialog', { name: 'Proposta topologica' });
  await expect(proposal).toContainText('Nuovo genitore per Spathiphyllum sp.');
  await proposal.getByRole('textbox', { name: 'Cerca nuovo genitore' }).fill('Philodendron sp.');
  await expect(proposal.getByRole('button', { name: /^Philodendron sp\./ })).toBeVisible();
  await expect(proposal).not.toContainText('???');
});

test('l’inspector apre su richiesta un elenco lungo di figli', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // Ten more species under Larix, which then has eleven children.
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('phylla');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(['nodes', 'placements'], 'readwrite');
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve) => {
        request.onsuccess = () => resolve(request.result);
      });
    const byName = transaction.objectStore('nodes').index('canonicalName');
    const larix = await read<{ id: string }>(byName.get('Larix'));
    const species = await read<Record<string, unknown>>(byName.get('Larix decidua'));
    for (let index = 0; index < 10; index += 1) {
      transaction
        .objectStore('nodes')
        .put({ ...species, id: `e2e-larice-${index}`, canonicalName: `Larix e2e${index}`, note: null });
      transaction.objectStore('placements').put({
        id: `e2e-larice-sotto-larix-${index}`,
        childId: `e2e-larice-${index}`,
        parentId: larix.id,
        order: 10 + index,
        status: 'active',
        sourceIds: [],
        createdAt: new Date().toISOString()
      });
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  });
  await page.reload();
  await waitForPoster(page);
  // Open Tree never saw these children, so Larix forks into an unverified rake:
  // its nine inner arms leave the shared bar in a sharp T, and so does the lowest,
  // since the bar goes on into Larix's coverage mark: only the top arm rounds.
  const unverified = async () =>
    (await junctionCensus(page))
      .filter((junction) => junction.status === 'unverified')
      .map(({ shape, arms }) => ({ shape, arms: arms.length, rounded: arms.filter((arm) => arm.rounded).length }));
  await expect.poll(unverified, { timeout: 10_000 }).toEqual([{ shape: 'rake', arms: 11, rounded: 1 }]);
  // From afar its ring steps out with the coverage marks: it is drawn, and keyed, as a rake.
  const legend = page.getByRole('list', { name: 'Legenda del cladogramma' });
  const ring = page.locator('.unverified-ring');
  await expect(ring).toHaveCount(1);
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'far');
  await expect(ring).toHaveCSS('opacity', '0');
  await expect(legend.locator('.cladogram-legend__unverified')).toHaveCount(0);
  await expect(legend.locator('.cladogram-legend__rake')).toHaveCount(1);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix');
  await page.getByRole('button', { name: /^Larix genere/ }).click();

  const inspector = page.locator('.inspector');
  // Near, it sits on the rake's junction, where every arm leaves.
  await expect(page.locator('.tree-canvas')).toHaveAttribute('data-lod', 'near');
  await expect(ring).toHaveCSS('opacity', '1');
  // The legend keys it, with the rake's swatch, apart from a rake whose order Open Tree does not know.
  await expect(legend.locator('.cladogram-legend__unverified')).toHaveText(
    'Ordine non verificato: gruppo modificato dopo la verifica'
  );
  await expect(legend.locator('.cladogram-legend__unverified svg')).toHaveAttribute('height', '12');
  // Its swatch, and the rake itself, carry the ring that tells it from an order Open Tree does not know.
  await expect(legend.locator('.cladogram-legend__unverified .cladogram-legend__ring')).toHaveCount(1);
  await expect(legend.locator('.cladogram-legend__rake .cladogram-legend__ring')).toHaveCount(0);
  const ringAt = (await ring.getAttribute('transform'))!.match(/-?[\d.]+(?:e[-+]?\d+)?/gi)!.map(Number);
  const { lane } = (await junctionCensus(page)).find((junction) => junction.status === 'unverified')!;
  expect(ringAt[0]).toBeCloseTo(lane[0], 2);
  expect(ringAt[1]).toBeCloseTo(lane[1], 2);
  // Its count is the verification's, which this change makes stale: no number, so no warning either.
  await expect(inspector.locator('[data-verdict="coverage"] > span')).toHaveText([
    'Nel poster solo alcune specie di Larix'
  ]);
  const children = inspector.getByRole('list', { name: 'Figli di Larix nella collezione' });
  await expect(inspector.getByRole('heading', { name: 'Figli nella collezione (11)' })).toBeVisible();
  await expect(children.getByRole('button')).toHaveCount(8);
  await inspector.getByRole('button', { name: 'Mostra tutti (11)' }).press('Enter');
  await expect(children.getByRole('button')).toHaveCount(11);
  await expect(inspector.getByRole('button', { name: /^Mostra tutti/ })).toHaveCount(0);
  // The button is gone, and a keyboard user carries on from the first row it revealed.
  await expect(children.getByRole('button').nth(8)).toBeFocused();

  // Another taxon starts with its lists capped again.
  await children.getByRole('button', { name: /Larix e2e9$/ }).click();
  await expect(inspector.getByRole('heading', { name: 'Larix e2e9', exact: true })).toBeVisible();
  // Its fork claims no order, and with nothing verified to cite there is no provenance line.
  await expect(inspector.locator('[data-verdict="placement"] > span')).toHaveText([
    'Ordine non verificato: il gruppo è cambiato dopo la verifica su Open Tree'
  ]);
  await expect(inspector.locator('.verdict-provenance')).toHaveCount(0);
  await expect(inspector.getByRole('list', { name: 'Altri figli di Larix' }).getByRole('button')).toHaveCount(8);
  await expect(inspector.getByRole('button', { name: 'Mostra tutti (10)' })).toBeVisible();

  // Selected through another arm, the ring goes with the selection's path: lit and raised with it.
  await inspector.getByRole('button', { name: 'Mostra tutti (10)' }).click();
  await inspector
    .getByRole('list', { name: 'Altri figli di Larix' })
    .getByRole('button', { name: /Larix decidua$/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'Larix decidua', exact: true })).toBeVisible();
  await expect(ring).toHaveCount(1);
  await expect(page.locator('.react-flow__edge.is-lineage .unverified-ring')).toHaveCount(1);
});

test('comprimere un clade sotto Angiosperme o filtrare i clade non blocca la tela', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  const search = page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true });
  await search.fill('magnoliidi');
  await page.getByRole('button', { name: /^magnoliidi clade/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);

  const clade = page.locator('article[aria-label="magnoliidi"]');
  await clade.getByRole('button', { name: 'Comprimi ramo' }).click();
  await expect(clade.getByRole('button', { name: 'Espandi ramo' })).toBeVisible();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('article[aria-label="Canellales"]')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);

  // The collapse is saved: after a reload the tree is drawn and can be expanded.
  await expect.poll(() => savedCollapsedNames(page)).toEqual(['magnoliidi']);
  await page.reload();
  await waitForPoster(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await openSearch(page);
  await search.fill('magnoliidi');
  await page.getByRole('button', { name: /^magnoliidi clade/ }).click();
  await clade.getByRole('button', { name: 'Espandi ramo' }).click();
  await expect(clade.getByRole('button', { name: 'Comprimi ramo' })).toBeVisible();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.getByRole('button', { name: 'Chiudi inspector' }).click();
  await openSearch(page);
  await page
    .getByRole('region', { name: 'Filtra per rango' })
    .getByRole('button', { name: 'CLADE', exact: true })
    .click();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('article[aria-label="magnoliidi"]')).toHaveCount(1);
});

test('due comprimi nello stesso istante restano entrambi dopo il ricaricamento', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // Both clicks land before the first layout commits, so the second one must
  // not start from the collapsed set the cards were built with.
  await page.evaluate(() => {
    for (const name of ['Pinaceae', 'Cupressales']) {
      document.querySelector<HTMLButtonElement>(`article[aria-label="${name}"] .node-collapse`)!.click();
    }
  });
  for (const name of ['Pinaceae', 'Cupressales']) {
    await expect(page.locator(`article[aria-label="${name}"] .node-collapse`)).toHaveAttribute(
      'aria-label',
      new RegExp(`^Espandi ramo ${name}, `)
    );
  }
  await expect.poll(() => savedCollapsedNames(page)).toEqual(['Cupressales', 'Pinaceae']);

  await page.reload();
  await waitForPoster(page);
  for (const name of ['Pinaceae', 'Cupressales']) {
    await expect(page.locator(`article[aria-label="${name}"] .node-collapse`)).toHaveAttribute(
      'aria-label',
      new RegExp(`^Espandi ramo ${name}, `)
    );
  }
  await expect(page.locator('article[aria-label="Larix decidua"], article[aria-label="Cupressaceae"]')).toHaveCount(0);
});

test('un errore di layout nomina i taxa e permette di espandere tutti i rami', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  // Data the app itself never writes: Larix decidua under a second active
  // parent, plus a saved collapse elsewhere in the tree.
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('phylla');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(['nodes', 'placements', 'layoutStates'], 'readwrite');
    const read = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve) => {
        request.onsuccess = () => resolve(request.result);
      });
    const byName = transaction.objectStore('nodes').index('canonicalName');
    const [larch, ginkgo, cupressales] = await Promise.all(
      ['Larix decidua', 'Ginkgo', 'Cupressales'].map((name) => read<{ id: string }>(byName.get(name)))
    );
    transaction.objectStore('placements').put({
      id: 'e2e-secondo-genitore',
      childId: larch.id,
      parentId: ginkgo.id,
      order: 0,
      status: 'active',
      sourceIds: [],
      createdAt: new Date().toISOString()
    });
    const layouts = transaction.objectStore('layoutStates');
    const poster = await read<Record<string, unknown>>(layouts.get('poster'));
    layouts.put({ ...poster, collapsedIds: [cupressales.id] });
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  });

  await page.reload();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Impossibile disegnare Larix decidua: ha più di un genitore attivo.');
  await expect(alert).not.toContainText(/legacy-|visual-/);
  await alert.getByRole('button', { name: 'Espandi tutto' }).click();
  await expect(alert.getByRole('button', { name: 'Espandi tutto' })).toHaveCount(0);
  await expect.poll(() => savedCollapsedNames(page)).toEqual([]);

  await page.reload();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect(alert).toBeVisible();
  await expect(alert.getByRole('button', { name: 'Espandi tutto' })).toHaveCount(0);
});

test('uno spostamento dall’inspector tiene fermo il taxon mentre l’albero si riorganizza', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix decidua');
  await page.getByRole('button', { name: /^Larix decidua specie/ }).click();
  await expect.poll(async () => (await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  const card = page.locator('article[aria-label="Larix decidua"]');
  const world = () => card.evaluate((element) => (element.closest('.react-flow__node') as HTMLElement).style.transform);
  const [before, worldBefore] = await Promise.all([card.boundingBox(), world()]);

  await page.locator('.inspector').getByRole('button', { name: 'Proponi una nuova collocazione' }).click();
  const proposal = page.getByRole('dialog', { name: 'Proposta topologica' });
  await proposal.getByRole('textbox', { name: 'Cerca nuovo genitore' }).fill('Pinaceae');
  await proposal.getByRole('button', { name: /^Pinaceae/ }).click();
  await expect(proposal.getByText(/Proposta valida/)).toBeVisible();
  await proposal.getByRole('textbox', { name: 'Fonte URL *' }).fill('https://example.org/larix');
  await proposal.getByRole('textbox', { name: 'Motivazione e citazione *' }).fill('Spostamento di prova');
  await proposal.getByRole('button', { name: 'Applica override' }).click();
  await expect(proposal).toHaveCount(0);

  // The card moves in the tree, and the view follows it: on screen it stays put.
  await expect.poll(world).not.toBe(worldBefore);
  await expect.poll(() => page.locator('.react-flow__edge.cladogram-edge--override').count()).toBe(1);
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-motion');
  await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
  expect((await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
  const after = await card.boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);
  expect(await inSafeArea(page, card)).toBe(true);
});

test('annulla uno spostamento con “Ripristina collocazione importata”', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix decidua');
  await page.getByRole('button', { name: /^Larix decidua specie/ }).click();
  const inspector = page.locator('.inspector');
  const restore = inspector.getByRole('button', { name: 'Ripristina collocazione importata' });
  await expect(inspector.getByText('Verificato con fonte')).toBeVisible();
  await expect(restore).toHaveCount(0);

  await inspector.getByRole('button', { name: 'Proponi una nuova collocazione' }).click();
  const proposal = page.getByRole('dialog', { name: 'Proposta topologica' });
  await proposal.getByRole('textbox', { name: 'Cerca nuovo genitore' }).fill('Pinaceae');
  await proposal.getByRole('button', { name: /^Pinaceae/ }).click();
  await expect(proposal.getByText(/Proposta valida/)).toBeVisible();
  await proposal.getByRole('textbox', { name: 'Fonte URL *' }).fill('https://example.org/larix');
  await proposal.getByRole('textbox', { name: 'Motivazione e citazione *' }).fill('Spostamento di prova');
  await proposal.getByRole('button', { name: 'Applica override' }).click();
  await expect(proposal).toHaveCount(0);
  await expect(inspector.getByText('Override locale con fonte')).toBeVisible();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.react-flow__edge.cladogram-edge--override').count()).toBe(1);
  const legend = page.getByRole('list', { name: 'Legenda del cladogramma' });
  await expect(legend).toContainText('Collocazione locale');
  // Pinaceae now forks into Larix and Larix decidua, which Open Tree's verification never saw: a fork of two
  // claims no order, and is drawn as any solid fork, which the solid key explains; only an unverified rake
  // has a key of its own.
  await expect(legend.locator('.cladogram-legend__unverified')).toHaveCount(0);
  await expect(legend).toContainText('Relazione sostenuta');
  // Pinaceae's children are no longer those Open Tree's verification counted: its numbers say so.
  const coverage = inspector.locator('.detail-list [data-verdict="coverage"] > span');
  const pinaceaeCoverage = [
    'Nel poster 1 degli 11\u00a0generi che la tassonomia di Open Tree attribuisce a Pinaceae',
    'Tra i mancanti: Pinus, Abies, Picea, Tsuga e Pseudotsuga'
  ];
  await inspector
    .locator('.lineage-list')
    .getByRole('button', { name: /Pinaceae/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'Pinaceae', exact: true })).toBeVisible();
  await expect(coverage).toHaveText([
    ...pinaceaeCoverage,
    'Conti non aggiornati: i figli del gruppo sono cambiati dopo la verifica su Open Tree'
  ]);
  await inspector
    .getByRole('list', { name: 'Figli di Pinaceae nella collezione' })
    .getByRole('button', { name: /Larix decidua/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'Larix decidua', exact: true })).toBeVisible();

  await restore.click();
  const confirm = page.getByRole('dialog', { name: 'Ripristinare la collocazione importata?' });
  await expect(confirm).toContainText('Larix decidua tornerà sotto Larix');
  await confirm.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(inspector.getByText('Verificato con fonte')).toBeVisible();
  await expect(restore).toHaveCount(0);
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.react-flow__edge.cladogram-edge--override').count()).toBe(0);
  await expect(legend.getByRole('listitem')).toHaveCount(4);
  await expect(legend).not.toContainText('Collocazione locale');
  await expect(legend.locator('.cladogram-legend__unverified')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await inspector.getByRole('button', { name: 'Fonti', exact: true }).click();
  await expect(inspector.getByRole('heading', { name: 'Spostamento di prova' })).toHaveCount(0);

  // Back where the verification found it, Pinaceae's numbers hold again.
  await inspector.getByRole('button', { name: 'Taxon', exact: true }).click();
  await inspector
    .locator('.lineage-list')
    .getByRole('button', { name: /Pinaceae/ })
    .click();
  await expect(inspector.getByRole('heading', { name: 'Pinaceae', exact: true })).toBeVisible();
  await expect(coverage).toHaveText(pinaceaeCoverage);
});

test.describe('aggiunta di un taxon dalle fonti', () => {
  // The PWA service worker fetches Open Tree and GBIF itself (NetworkFirst),
  // so its requests would never reach page.route.
  test.use({ serviceWorkers: 'block' });

  test('un taxon aggiunto usa il rango del Poster e siede nella colonna del suo rango', async ({ page }) => {
    const answered: string[] = [];
    await page.route(/^https:\/\/(api\.opentreeoflife\.org|api\.gbif\.org)\//, async (route) => {
      const request = route.request();
      const payload = recordedScienceResponse([LARIX_KAEMPFERI], request.url(), request.postData());
      if (payload === undefined) return route.fulfill({ status: 404, body: 'Non registrato' });
      answered.push(new URL(request.url()).pathname);
      return route.fulfill({ json: payload });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForPoster(page);

    await openSearch(page);
    await page.getByRole('button', { name: 'Aggiungi taxon' }).click();
    const dialog = page.getByRole('dialog', { name: 'Aggiungi un taxon' });
    await dialog.getByPlaceholder('Es. Calathea orbifolia').fill('Larix kaempferi');
    await dialog.getByRole('button', { name: 'Cerca', exact: true }).click();
    await dialog.getByRole('button', { name: /^Larix kaempferi/ }).click();
    await expect(dialog.locator('.detail-grid dd').first()).toHaveText(/^specie\s*fonte: species$/);
    const preview = dialog.getByRole('list').filter({ hasText: 'Pinaceae' });
    await expect(preview.getByRole('listitem').last()).toHaveText(/specie\s*Larix kaempferi/);
    await expect(preview.getByRole('listitem').nth(-2)).toHaveText(/genere\s*Larix/);
    await dialog.getByRole('button', { name: 'Conferma inserimento' }).click();
    await expect(dialog).toHaveCount(0);
    expect(answered.sort()).toEqual([
      '/v2/species/match',
      '/v3/taxonomy/taxon_info',
      '/v3/tnrs/autocomplete_name',
      '/v3/tnrs/match_names'
    ]);

    const expectDrawnInSpeciesColumn = async () => {
      await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
      await expect(page.getByRole('alert')).toHaveCount(0);
      const added = page.locator('article[aria-label="Larix kaempferi"]');
      await expect(added).toHaveAttribute('data-rank', 'specie');
      await expect(added.locator('h3')).toHaveCSS('font-style', 'italic');
      // Larix decidua, its sibling, is a species of the seed.
      const sibling = page.locator('article[aria-label="Larix decidua"]');
      await expect
        .poll(async () => {
          const [addedBox, siblingBox] = await Promise.all([added.boundingBox(), sibling.boundingBox()]);
          return addedBox && siblingBox ? Math.abs(addedBox.x - siblingBox.x) : Infinity;
        })
        .toBeLessThan(1);
    };
    await expectDrawnInSpeciesColumn();

    // Saved in the Poster's vocabulary, so a reload draws it the same way.
    const stored = await page.evaluate(async () => {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('phylla');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const node = await new Promise<{ kind: string; rank: string; sourceRank?: string }>((resolve) => {
        const request = database
          .transaction('nodes', 'readonly')
          .objectStore('nodes')
          .index('canonicalName')
          .get('Larix kaempferi');
        request.onsuccess = () => resolve(request.result);
      });
      database.close();
      return { kind: node.kind, rank: node.rank, sourceRank: node.sourceRank };
    });
    expect(stored).toEqual({ kind: 'taxon', rank: 'specie', sourceRank: 'species' });

    await page.reload();
    await waitForPoster(page);
    await openSearch(page);
    await page.getByRole('textbox', { name: 'Cerca nell’albero', exact: true }).fill('Larix kaempferi');
    await page.getByRole('button', { name: /^Larix kaempferi specie/ }).click();
    await expectDrawnInSpeciesColumn();
    // The source's own spelling of the rank stays visible.
    await expect(page.locator('.inspector .detail-list')).toContainText(/Rango nella fonte\s*species/);
  });

  test('un taxon aggiunto è inquadrato col suo ramo anche se le collocazioni arrivano dopo i taxa', async ({
    page
  }) => {
    await page.route(/^https:\/\/(api\.opentreeoflife\.org|api\.gbif\.org)\//, async (route) => {
      const request = route.request();
      const payload = recordedScienceResponse([LARIX_KAEMPFERI], request.url(), request.postData());
      return payload === undefined
        ? route.fulfill({ status: 404, body: 'Non registrato' })
        : route.fulfill({ json: payload });
    });
    // Once armed, a read of the placements alone answers late, so data read
    // table by table would reach the canvas with the new taxon but not its placement.
    await page.addInitScript(() => {
      const state = window as unknown as { slowPlacements?: boolean };
      const getAll = IDBObjectStore.prototype.getAll;
      const onsuccess = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
      IDBObjectStore.prototype.getAll = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['getAll']>) {
        const request = getAll.apply(this, args);
        const { mode, objectStoreNames } = this.transaction;
        if (
          state.slowPlacements &&
          this.name === 'placements' &&
          mode === 'readonly' &&
          objectStoreNames.length === 1
        ) {
          Object.defineProperty(request, 'onsuccess', {
            configurable: true,
            set(handler: ((event: Event) => void) | null) {
              onsuccess.set!.call(request, handler && ((event: Event) => setTimeout(() => handler(event), 150)));
            }
          });
        }
        return request;
      };
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForPoster(page);

    await openSearch(page);
    await page.getByRole('button', { name: 'Aggiungi taxon' }).click();
    const dialog = page.getByRole('dialog', { name: 'Aggiungi un taxon' });
    await dialog.getByPlaceholder('Es. Calathea orbifolia').fill('Larix kaempferi');
    await dialog.getByRole('button', { name: 'Cerca', exact: true }).click();
    await dialog.getByRole('button', { name: /^Larix kaempferi/ }).click();
    await expect(dialog.getByRole('button', { name: 'Conferma inserimento' })).toBeEnabled();
    await page.evaluate(() => {
      (window as unknown as { slowPlacements?: boolean }).slowPlacements = true;
    });
    await dialog.getByRole('button', { name: 'Conferma inserimento' }).click();
    await expect(dialog).toHaveCount(0);

    const added = page.locator('article[aria-label="Larix kaempferi"]');
    await expect(
      page.locator('.inspector').getByRole('heading', { name: 'Larix kaempferi', exact: true })
    ).toBeVisible();
    await expect.poll(async () => (await viewportTransform(page)).zoom, { timeout: 10_000 }).toBeCloseTo(1.35, 2);
    await expect(page.locator('.tree-canvas')).not.toHaveAttribute('data-animating');
    // No later relayout takes the view away from it.
    await page.waitForTimeout(600);
    expect((await viewportTransform(page)).zoom).toBeCloseTo(1.35, 2);
    expect(await inSafeArea(page, added)).toBe(true);
    // Its branch is drawn: the path from the root reaches it, as it would not reach a second root.
    await expect(page.locator('.react-flow__node.is-focused article[aria-label="Larix kaempferi"]')).toHaveCount(1);
    await expect.poll(() => page.locator('.react-flow__edge.is-lineage').count()).toBeGreaterThan(0);
  });
});
