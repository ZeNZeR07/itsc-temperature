import { formatTemp } from '../lib/format.js';
import { heatColor } from './heatColor.js';

const dot = (color) => ({ display: 'inline-block', width: 12, height: 12, borderRadius: 9999, background: color, border: '1px solid #fff', boxShadow: '0 0 0 1px #cbd5e1' });

// Colour key shared by the 2D and 3D plans (same colours as the sensor pins and the heatmap).
export default function Legend({ tMin, tMax }) {
  const stops = [0, 0.34, 0.67, 1].map((u) => `${heatColor(tMin + (tMax - tMin) * u, tMin, tMax)} ${u * 100}%`);
  return (
    <ul aria-label="คำอธิบายสี" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
      <li className="flex items-center gap-1"><span style={dot('#16a34a')} />เซนเซอร์ในเกณฑ์</li>
      <li className="flex items-center gap-1"><span style={dot('#dc2626')} />เซนเซอร์นอกเกณฑ์ (กะพริบ)</li>
      <li className="flex items-center gap-1"><span style={dot('#94a3b8')} />เซนเซอร์ออฟไลน์ / ยังไม่เคยส่งข้อมูล / ปิดใช้</li>
      <li className="flex items-center gap-1">
        <span style={{ display: 'inline-block', width: 14, height: 14, background: '#e2e8f0', border: '1px solid #334155', borderRadius: 2 }} />
        แอร์: ~ = ค่าประมาณจากเซนเซอร์ใกล้เคียง เพราะแอร์ไม่มีเซนเซอร์ของตัวเอง
      </li>
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>แผนที่ความร้อน:</span>
        <span className="flex items-center gap-1 whitespace-nowrap">
          <span style={dot(heatColor(tMin - 1, tMin, tMax))} />
          ต่ำกว่าเกณฑ์
        </span>
        <span className="flex items-center gap-1 whitespace-nowrap">
          {formatTemp(tMin)}
          <span style={{ display: 'inline-block', width: 96, height: 10, borderRadius: 3, background: `linear-gradient(to right, ${stops.join(', ')})` }} />
          {formatTemp(tMax)}
        </span>
        <span className="flex items-center gap-1 whitespace-nowrap">
          <span style={dot(heatColor(tMax + 1, tMin, tMax))} />
          สูงกว่าเกณฑ์
        </span>
      </li>
    </ul>
  );
}
