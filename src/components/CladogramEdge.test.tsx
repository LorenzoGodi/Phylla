import { Position } from '@xyflow/react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cladogramEdgePath } from '../edgePath';
import { CladogramEdge, type CladogramEdgeData } from './CladogramEdge';

/** CladogramEdge drawing an arm that drops 40 px from its junction's lane point. */
function renderArm(data: Partial<CladogramEdgeData>) {
  return render(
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
}

/** The path CladogramEdge draws for that arm. */
function drawnPath(data: Partial<CladogramEdgeData>): string {
  const { container, unmount } = renderArm(data);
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

describe('segni di copertura', () => {
  it('un braccio porta il segno del suo genitore: punti in colonna, in px di schermo, mai tratteggiati', () => {
    const { container } = renderArm({
      dashed: true,
      coverage: { parentId: 'rosales', x: 10, y: 60, dx: 0, lone: false, dots: 3 }
    });
    const mark = container.querySelector<SVGGElement>('.coverage-mark')!;
    expect(mark.getAttribute('transform')).toBe('translate(10 60)');
    expect(mark.dataset).toMatchObject({ parent: 'rosales', dots: '3' });
    expect(mark.hasAttribute('data-lone')).toBe(false);
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(
      [...mark.querySelectorAll('.coverage-mark__dots circle')].map((dot) =>
        ['cx', 'cy', 'r'].map((name) => Number(dot.getAttribute(name)))
      )
    ).toEqual([
      [0, 3.6, 1.1],
      [0, 7.1, 1.1],
      [0, 10.6, 1.1]
    ]);
    expect(mark.querySelector('[style]')).toBeNull();
  });

  it('un figlio solo porta due punti accanto alla scheda, e nessun braccio senza segno ne disegna', () => {
    const { container } = renderArm({ coverage: { parentId: 'laurales', x: 10, y: 20, dx: 6, lone: true, dots: 2 } });
    const mark = container.querySelector<SVGGElement>('.coverage-mark')!;
    expect(mark.hasAttribute('data-lone')).toBe(true);
    expect([...mark.querySelectorAll('circle')].map((dot) => dot.getAttribute('cx'))).toEqual(['6', '6']);
    expect(renderArm({}).container.querySelector('.coverage-mark')).toBeNull();
  });
});
