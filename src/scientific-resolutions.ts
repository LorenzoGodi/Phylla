export type ResolutionTree = string | readonly [ResolutionTree, ResolutionTree];

export interface SourceBackedResolution {
  parentCanonicalName: string;
  childCanonicalNames: readonly string[];
  tree: ResolutionTree;
  source: {
    provider: 'OpenTree';
    datasetVersion: 'opentree16.1';
    taxonomyVersion: 'ott3.7draft3';
    accessedAt: '2026-07-19';
    endpoint: 'https://api.opentreeoflife.org/v3/tree_of_life/induced_subtree';
    supportingStudies: number;
  };
}

const source = (supportingStudies: number): SourceBackedResolution['source'] => ({
  provider: 'OpenTree',
  datasetVersion: 'opentree16.1',
  taxonomyVersion: 'ott3.7draft3',
  accessedAt: '2026-07-19',
  endpoint: 'https://api.opentreeoflife.org/v3/tree_of_life/induced_subtree',
  supportingStudies
});

/**
 * Complete induced subtrees whose children all resolved unambiguously in the
 * OpenTree synthetic tree. The remaining legacy polytomies deliberately stay
 * unresolved: a partial induced subtree must never become a silent topology.
 */
export const SOURCE_BACKED_RESOLUTIONS: readonly SourceBackedResolution[] = [
  {
    parentCanonicalName: 'Pinopsida',
    childCanonicalNames: ['Pinales', 'Araucariales', 'Cupressales'],
    tree: [['Araucariales', 'Cupressales'], 'Pinales'],
    source: source(6)
  },
  {
    parentCanonicalName: 'Cupressales',
    childCanonicalNames: ['Cupressaceae', 'Taxaceae', 'Sciadopityaceae'],
    tree: [['Cupressaceae', 'Taxaceae'], 'Sciadopityaceae'],
    source: source(5)
  },
  {
    parentCanonicalName: 'Ericales',
    childCanonicalNames: ['Primulaceae', 'Ebenaceae', 'Theaceae', 'Actinidiaceae'],
    tree: [
      ['Primulaceae', 'Ebenaceae'],
      ['Theaceae', 'Actinidiaceae']
    ],
    source: source(6)
  },
  {
    parentCanonicalName: 'Solanum',
    childCanonicalNames: ['Solanum lycopersicum', 'Solanum tuberosum', 'Solanum melongena'],
    tree: ['Solanum melongena', ['Solanum tuberosum', 'Solanum lycopersicum']],
    source: source(7)
  }
] as const;
