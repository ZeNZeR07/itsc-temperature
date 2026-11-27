import { Children } from 'react';

// Test double for 'recharts' (jsdom has no layout, so the real charts draw nothing). Every piece leaves its props as data-*
// attributes so tests can check what a page asked the chart to draw:
//   vi.mock('recharts', async () => (await import('../charts/chartMock.jsx')).chartMock());
export function chartMock() {
  const Box = ({ children }) => <div>{children}</div>;
  const Nothing = () => null;
  const XAxis = ({ domain }) => <i data-testid="x-axis" data-domain={JSON.stringify(domain)} />;
  const LineChart = ({ data, children }) => {
    const x = Children.toArray(children).find((c) => c?.type === XAxis);
    return (
      <div data-testid="chart" data-rows={data.length} data-json={JSON.stringify(data)} data-domain={JSON.stringify(x?.props.domain)}>
        {children}
      </div>
    );
  };
  const Line = ({ dataKey, name, connectNulls, dot }) => (
    <i data-testid="line" data-key={dataKey} data-name={name} data-connect-nulls={String(!!connectNulls)} data-dot={String(!!dot)} />
  );
  const YAxis = ({ domain }) => <i data-testid="y-axis" data-domain={JSON.stringify(domain)} />;
  const ReferenceArea = ({ x1, x2, y1, y2, fill, ifOverflow }) => (
    <i data-testid="ref-area" data-x1={x1} data-x2={x2} data-y1={y1} data-y2={y2} data-fill={fill} data-overflow={ifOverflow} />
  );
  const ReferenceLine = ({ x, y, ifOverflow }) => <i data-testid="ref-line" data-x={x} data-y={y} data-overflow={ifOverflow} />;
  const Tooltip = ({ formatter }) => <i data-testid="tooltip" data-sample={String(formatter?.(24, 'x'))} data-sample-est={String(formatter?.(24, '~แอร์ AC-1'))} data-sample-null-est={String(formatter?.(null, '~แอร์ AC-1'))} />;
  return { ResponsiveContainer: Box, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid: Nothing, ReferenceLine, ReferenceArea, Legend: Nothing, Brush: Nothing };
}
