import { ChevronRight, CircleAlert, Leaf } from 'lucide-react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { ForkPlanRef, ForkShape, ForkStroke, ForkVerdict } from '../cladogram';
import { RANK_WATERMARK_OFFSET, RANK_WATERMARK_PITCH } from '../constants';
import { taxonDisplayName } from '../domain';
import { filteredBranchesLine } from '../forkLabels';
import type { AssignedTaxonTag, NodeAppearance, RankDefinition, ScientificNode } from '../types';
import { TagChip } from './TaxonTags';

export interface PhyllaNodeData extends Record<string, unknown> {
  node: ScientificNode;
  rank: RankDefinition | null;
  appearance: NodeAppearance;
  cardWidth: number;
  specimenCount: number;
  tags: AssignedTaxonTag[];
  collapsed: boolean;
  hasChildren: boolean;
  /** Taxa a collapsed branch hides (its descendants in the whole tree, cards only); 0 when expanded. */
  hiddenCount: number;
  /** Children the view's filters leave out (see viewHiddenChildCount); 0 for a collapsed branch. */
  filteredCount: number;
  /** For a junction: the grouping it draws, and the plan junction it stands for. */
  fork?: { stroke?: ForkStroke; shape?: ForkShape; status?: ForkVerdict; planRef?: ForkPlanRef };
  onToggleCollapse: (id: string) => void;
  /** The layout that built the node: the canvas reveals a layout once React Flow has measured its nodes. */
  layoutGen: number;
}

export type PhyllaFlowNode = Node<PhyllaNodeData, 'phylla'>;

// The wedge of a collapsed branch, in world px: long and slim, so it reads as a
// clade fanning out rather than an arrowhead. With its gap and a three-digit count
// (canvas.css) the marker stays narrower than the corridor margin (36 / 44 in
// cladogram.ts), so it never reaches the first junction lane past the column.
const COLLAPSED_WEDGE: Record<NodeAppearance, { width: number; height: number }> = {
  compact: { width: 10, height: 6 },
  detailed: { width: 14, height: 8 }
};

/**
 * What a collapsed branch hides, drawn where its branches would start: the
 * collapsed-clade wedge of tree viewers, then the number of hidden taxa. It sits
 * in the gutter right of the card, outside the card (which clips, and which the
 * far tile covers) and outside the layout: no node, no edge, no measured size.
 * Hidden from assistive technology: the collapse button already says the count.
 */
function CollapsedMarker({ appearance, hiddenCount }: { appearance: NodeAppearance; hiddenCount: number }) {
  return (
    <div className={`collapsed-marker collapsed-marker--${appearance}`} aria-hidden="true">
      <CollapsedWedge appearance={appearance} />
      <span className="collapsed-marker__count">+{hiddenCount}</span>
    </div>
  );
}

/** The collapsed marker's wedge, which the legend repeats. */
export function CollapsedWedge({ appearance }: { appearance: NodeAppearance }) {
  const { width, height } = COLLAPSED_WEDGE[appearance];
  return (
    <svg className="collapsed-marker__wedge" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <path d={`M0 ${height / 2}L${width} 0V${height}Z`} />
    </svg>
  );
}

/** The filter cue's funnel, which the legend repeats. */
export function FilterFunnel() {
  return (
    <svg className="filter-cue__funnel" width={7} height={7} viewBox="0 0 7 7" aria-hidden="true">
      <path d="M0 0.5H7L4.3 3.6V6.5L2.7 5.5V3.6Z" />
    </svg>
  );
}

/**
 * What the view's filters leave out below a card: a small funnel and '+N', just
 * past its rank band, just above its branch axis, so a branch leaving the card
 * runs below it (canvas.css). Muted, and unlike the collapsed marker it names
 * how many branches it hides for assistive technology, since no button does, in the
 * Inspector's words (filteredBranchesLine). Outside the layout, like the
 * collapsed marker.
 */
function FilterCue({ appearance, count }: { appearance: NodeAppearance; count: number }) {
  return (
    <div className={`filter-cue filter-cue--${appearance}`} role="img" aria-label={filteredBranchesLine(count)}>
      <FilterFunnel />
      <span aria-hidden="true">+{count}</span>
    </div>
  );
}

const verificationLabels = {
  verified_source: 'Verificato',
  legacy_review: 'Da revisionare',
  legacy_incomplete: 'Incompleto',
  local_override: 'Override locale'
} as const;

// No `selected` prop: React Flow's own selection is off, and the selection ring
// comes from the canvas (is-focused on the wrapper), which follows the app's.
export function PhyllaNode({ data }: NodeProps<PhyllaFlowNode>) {
  const { node, rank, appearance } = data;
  if (node.kind === 'branch') {
    return (
      <div
        className="branch-node"
        aria-hidden="true"
        data-stroke={data.fork?.stroke}
        data-shape={data.fork?.shape}
        data-status={data.fork?.status}
        data-plan-parent={data.fork?.planRef?.parentId}
        data-plan-junction={data.fork?.planRef?.junctionId}
      >
        {/* Handles only let React Flow measure the node; edges use the layout's anchors. */}
        <Handle type="target" position={Position.Left} isConnectable={false} />
        <Handle type="source" position={Position.Right} isConnectable={false} />
      </div>
    );
  }

  const displayName = taxonDisplayName(node);
  // Named after the taxon, so a list of buttons tells them apart, with what a
  // collapsed branch hides. The verb stays first: it matches the visible text.
  const collapseLabel = data.collapsed
    ? `Espandi ramo ${displayName}, ${data.hiddenCount} ${data.hiddenCount === 1 ? 'taxon nascosto' : 'taxa nascosti'}`
    : `Comprimi ramo ${displayName}`;
  // Collapsed with nothing below it (its children moved away), a card is a plain leaf.
  const hidesTaxa = data.collapsed && data.hiddenCount > 0;

  const card = (
    <article
      className={`taxon-node taxon-node--${node.kind} taxon-node--${appearance}`}
      style={
        {
          '--rank-color': rank?.color ?? 'var(--rank-fallback-band)',
          '--rank-chip': rank?.chip ?? 'var(--rank-fallback-chip)',
          width: data.cardWidth
        } as React.CSSProperties
      }
      data-rank={node.rank ?? 'clade'}
      data-appearance={appearance}
      data-card-width={data.cardWidth}
      data-collapsed={hidesTaxa || undefined}
      aria-label={displayName}
      title={displayName}
    >
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div className="taxon-node__content">
        {appearance === 'compact' ? (
          <>
            <div className="taxon-node__title-row">
              <h3 className={rank?.italic ? 'is-scientific' : ''}>{displayName}</h3>
            </div>
            <div className="taxon-node__meta">
              {data.hasChildren && (
                <button
                  type="button"
                  className="node-collapse nodrag nopan"
                  onClick={(event) => {
                    event.stopPropagation();
                    data.onToggleCollapse(node.id);
                  }}
                  aria-label={collapseLabel}
                  aria-expanded={!data.collapsed}
                  // Icon only: the tooltip is its one visible hint.
                  title={data.collapsed ? 'Espandi ramo' : 'Comprimi ramo'}
                >
                  <ChevronRight size={13} className={data.collapsed ? '' : 'is-open'} />
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <header className="taxon-node__detailed-header">
              <div className="taxon-node__heading">
                <h3 className={rank?.italic ? 'is-scientific' : ''}>{displayName}</h3>
                {node.commonNames[0] && <p className="taxon-node__common">{node.commonNames[0]}</p>}
              </div>
              {data.specimenCount > 0 && (
                <span
                  className="taxon-node__specimen-count"
                  role="img"
                  aria-label={`${data.specimenCount} ${data.specimenCount === 1 ? 'esemplare associato' : 'esemplari associati'}`}
                  title={`${data.specimenCount} ${data.specimenCount === 1 ? 'esemplare' : 'esemplari'}`}
                >
                  <Leaf size={15} aria-hidden="true" />
                  <strong>{data.specimenCount}</strong>
                </span>
              )}
            </header>
            {(node.note || node.verificationStatus !== 'verified_source') && (
              <div className="taxon-node__info">
                {node.note && <p className="taxon-node__note">{node.note}</p>}
                {node.verificationStatus !== 'verified_source' && (
                  <span className={`taxon-node__status taxon-node__status--${node.verificationStatus}`}>
                    <CircleAlert size={11} aria-hidden="true" />
                    {verificationLabels[node.verificationStatus]}
                  </span>
                )}
              </div>
            )}
            {data.tags.length > 0 && (
              <div className="taxon-node__tags" aria-label="Tag botanici">
                {data.tags.slice(0, 2).map((tag) => (
                  <TagChip tag={tag} card key={tag.tagId} />
                ))}
                {data.tags.length > 2 && <span className="tag-chip tag-chip--more">+{data.tags.length - 2}</span>}
              </div>
            )}
            {(node.authorship || data.hasChildren) && (
              <div className="taxon-node__footer">
                {node.authorship && <span className="taxon-node__authorship">{node.authorship}</span>}
                {data.hasChildren && (
                  <footer className="taxon-node__actions">
                    <button
                      type="button"
                      className="node-collapse node-collapse--detailed nodrag nopan"
                      onClick={(event) => {
                        event.stopPropagation();
                        data.onToggleCollapse(node.id);
                      }}
                      aria-label={collapseLabel}
                      aria-expanded={!data.collapsed}
                    >
                      <ChevronRight size={13} className={data.collapsed ? '' : 'is-open'} />
                      <span>{data.collapsed ? 'Espandi' : 'Comprimi'}</span>
                    </button>
                  </footer>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </article>
  );
  // The markers are the card's siblings in React Flow's wrapper, placed from its edges.
  // One shape whether it shows or not: the card, and a focused button in it, never remount.
  return (
    <>
      {card}
      {hidesTaxa && <CollapsedMarker appearance={appearance} hiddenCount={data.hiddenCount} />}
      {!hidesTaxa && data.filteredCount > 0 && <FilterCue appearance={appearance} count={data.filteredCount} />}
    </>
  );
}

export interface RankBandData extends Record<string, unknown> {
  label: string;
  color: string;
  chip: string;
  watermarkCount?: number;
}

export type RankBandFlowNode = Node<RankBandData, 'rankBand'>;

export function RankBand({ data }: NodeProps<RankBandFlowNode>) {
  const watermarkCount = Math.max(1, data.watermarkCount ?? 1);
  return (
    <div
      className="rank-band"
      style={{ '--rank-band-color': data.color, '--rank-chip': data.chip } as React.CSSProperties}
      aria-hidden="true"
      data-rank-watermark={data.label.toLocaleLowerCase('it')}
    >
      {Array.from({ length: watermarkCount }, (_, index) => (
        <span
          className="rank-band__watermark"
          style={{ top: `${index * RANK_WATERMARK_PITCH + RANK_WATERMARK_OFFSET}px` }}
          key={index}
        >
          {data.label.toLocaleUpperCase('it')}
        </span>
      ))}
    </div>
  );
}
