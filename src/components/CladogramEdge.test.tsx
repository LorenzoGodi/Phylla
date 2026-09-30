import { Position } from '@xyflow/react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cladogramEdgePath } from '../edgePath';
import { CladogramEdge, type CladogramEdgeData } from './CladogramEdge';

/** The path CladogramEdge draws for an arm that drops 40 px from its junction's lane point. */
function drawnPath(data: Partial<CladogramEdgeData>): string {
  const { container, unmount } = render(
    <svg>
      <CladogramEdge
        id="arm"
        source="junction"
        target="child"
        sourceX={0}
        sourceY={0}
        targetX={0}
        targetY={0}
        sourcePosition={Position.Right}
        targetPosition={Position.Left}
        data={{ sx: 10, sy: 20, tx: 110, ty: 60, fromJunction: true, dashed: false, override: false, ...data }}
      />
    </svg>
  );
  const path = container.querySelector('.react-flow__edge-path')?.getAttribute('d') ?? '';
  unmount();
  return path;
}

describe('bracci disegnati', () => {
  it('un braccio interno di un rastrello lascia la barra con un angolo netto, gli altri lo arrotondano', () => {
    expect(drawnPath({ innerArm: true })).toBe(cladogramEdgePath(10, 20, 110, 60, true, 0));
    expect(drawnPath({ innerArm: true })).not.toContain('Q');
    expect(drawnPath({ innerArm: false })).toBe(cladogramEdgePath(10, 20, 110, 60, true));
    expect(drawnPath({})).toContain('Q');
  });
});
