import { expect, test } from '@playwright/test';

async function waitForPoster(page: import('@playwright/test').Page) {
  await expect(page.locator('.tree-canvas--poster')).toBeVisible();
  await expect(page.getByText('Calcolo del layout…')).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => page.locator('.taxon-node').count(), { timeout: 20_000 }).toBeGreaterThan(200);
}

async function openSearch(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Cerca', exact: true }).click();
  await expect(page.locator('#search-drawer')).toBeVisible();
}

async function viewportTransform(page: import('@playwright/test').Page) {
  return page.locator('.react-flow__viewport').evaluate((element) => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
    return { x: matrix.m41, y: matrix.m42, zoom: matrix.m11 };
  });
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
  const compactColumns = await page.locator('.taxon-node--compact').evaluateAll((cards) => ({
    distinctWidths: new Set(cards.map((card) => card.getAttribute('data-card-width'))).size,
    overflowingNames: cards.filter((card) => {
      const title = card.querySelector('h3');
      return title ? title.scrollWidth > title.clientWidth + 1 : false;
    }).length
  }));
  expect(compactColumns.distinctWidths).toBeGreaterThan(2);
  expect(compactColumns.overflowingNames).toBe(0);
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
  expect(
    await page.locator('.taxon-node--detailed').evaluateAll(
      (cards) =>
        cards.filter((card) => {
          const title = card.querySelector('h3');
          return title ? title.scrollWidth > title.clientWidth + 1 : false;
        }).length
    )
  ).toBe(0);

  await page.reload();
  await waitForPoster(page);
  await expect(page.getByRole('button', { name: 'Dettagliati', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('distingue diramazioni complete e parziali senza tratteggiare il tronco entrante', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForPoster(page);

  await expect(page.locator('.cladogram-legend')).toHaveText(/Ramo parziale · sono mostrati solo alcuni figli/);
  const partialStaff = page.locator('g[data-branch-completeness="partial"]');
  const completeStaff = page.locator('g[data-branch-completeness="complete"]');
  await expect.poll(() => partialStaff.count()).toBeGreaterThan(0);
  await expect.poll(() => completeStaff.count()).toBeGreaterThan(0);

  expect(
    await partialStaff.evaluateAll((groups) =>
      groups.every((group) => {
        const path = group.querySelector<SVGPathElement>('.react-flow__edge-path');
        return Boolean(path?.style.strokeDasharray);
      })
    )
  ).toBe(true);
  expect(
    await completeStaff.evaluateAll((groups) =>
      groups.every((group) => {
        const path = group.querySelector<SVGPathElement>('.react-flow__edge-path');
        return !path?.style.strokeDasharray;
      })
    )
  ).toBe(true);

  const incomingTrunks = page.locator('.react-flow__edge').filter({
    has: page.locator('g:not([data-branch-completeness]) .react-flow__edge-path')
  });
  await expect.poll(() => incomingTrunks.count()).toBeGreaterThan(0);
  expect(
    await incomingTrunks
      .first()
      .locator('.react-flow__edge-path')
      .evaluate((path) => !(path as SVGPathElement).style.strokeDasharray)
  ).toBe(true);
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
  await family.getByRole('button', { name: 'Comprimi ramo' }).click();
  await expect(family.getByRole('button', { name: 'Espandi ramo' })).toBeVisible();
  await expect(page.locator('article[aria-label="Larix decidua"]')).toHaveCount(0);
  await page.waitForTimeout(800);
  const after = await family.boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(2);

  // A collapsed branch keeps its control, so it can be expanded again.
  await family.getByRole('button', { name: 'Espandi ramo' }).click();
  await expect(family.getByRole('button', { name: 'Comprimi ramo' })).toBeVisible();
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
