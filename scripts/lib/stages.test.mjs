// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { shortLabelOf } from './stages.mjs';

describe('etichette degli studi', () => {
  it('due autori si nominano entrambi, in ogni forma della citazione', () => {
    // The references of opentree16.1, as find_studies gives them.
    expect(shortLabelOf('pg_1944', 'Tank, D., M. Donoghue. 2010. Phylogeny and phylogenetic nomenclature…', 2010)).toBe(
      'Tank & Donoghue 2010'
    );
    expect(
      shortLabelOf('ot_1391', "Satoshi Eguchi, Minoru N. Tamura, 2016, 'Evolutionary timescale of monocots…'", 2016)
    ).toBe('Eguchi & Tamura 2016');
    expect(shortLabelOf('pg_283', 'Zhang, L. B., & Simmons, M. P. (2006). Phylogeny and delimitation…', 2006)).toBe(
      'Zhang & Simmons 2006'
    );
    expect(shortLabelOf('x', 'Rossi, Mario, Anna Bianchi. 2012. Titolo.', 2012)).toBe('Rossi & Bianchi 2012');
    expect(shortLabelOf('x', 'Rossi M. and Bianchi A. 2012. Titolo.', 2012)).toBe('Rossi & Bianchi 2012');
  });

  it('uno solo per cognome, tre o più col primo e "et al."', () => {
    expect(shortLabelOf('x', 'Rossi, A. 2020. Titolo.', 2020)).toBe('Rossi 2020');
    // One author with a given name, or two surnames: no co-author is dropped.
    expect(shortLabelOf('x', 'Smith, Jones 2010. Titolo.', 2010)).toBe('Smith et al. 2010');
    expect(
      shortLabelOf('ot_1003', 'Särkinen, Tiina , Lynn Bohs, Richard G. Olmstead, Sandra Knapp. 2013. A…', 2013)
    ).toBe('Särkinen et al. 2013');
    expect(shortLabelOf('ot_1417', 'Barber N.A., Jones H.P., & Gibson D.J. 2016. Phylogenetic diversity…', 2016)).toBe(
      'Barber et al. 2016'
    );
    expect(
      shortLabelOf('pg_1242', 'Laurin-Lemay, S., Brinkmann, H., & Philippe, H. (2012). Origin of land plants…', 2012)
    ).toBe('Laurin-Lemay et al. 2012');
    expect(
      shortLabelOf('ot_1050', 'Azani, Nasim, et al. "A new subfamily classification…" Taxon 66.1 (2017)', 2017)
    ).toBe('Azani et al. 2017');
    expect(
      shortLabelOf('pg_2661', 'Schönenberger, J. [et al. 2005], Anderberg, A. A., & Sytsma, K. J. 2005.', 2005)
    ).toBe('Schönenberger et al. 2005');
  });

  it('senza l’anno nel testo non si contano gli autori; senza un cognome resta l’identificativo', () => {
    expect(shortLabelOf('x', 'Tank, D., M. Donoghue. Phylogeny…', 2010)).toBe('Tank et al. 2010');
    expect(shortLabelOf('x', 'Tank, D., M. Donoghue. 2010.', null)).toBe('Tank et al.');
    expect(shortLabelOf('ot_9', '', 2010)).toBe('ot_9');
    expect(shortLabelOf('ot_9', '2010', 2010)).toBe('ot_9');
  });
});
