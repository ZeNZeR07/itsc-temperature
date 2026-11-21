import { describe, expect, it } from 'vitest';
import { formatDetail } from './AuditPage.jsx';

describe('audit detail text', () => {
  it('shows an empty list as "—" instead of a blank value (e.g. ลบ gateway with no open incidents)', () => {
    expect(formatDetail({ id: 5, closedIncidents: [], unlinkedSensors: 0 })).toBe('id: 5 · closedIncidents: — · unlinkedSensors: 0');
  });
  it('joins lists and stringifies objects as before', () => {
    expect(formatDetail({ closedIncidents: [3, 4], fields: { a: 1 } })).toBe('closedIncidents: 3, 4 · fields: {"a":1}');
  });
  it('formats a MAC like every other page (a4:c1:…), also inside text', () => {
    expect(formatDetail({ mac: 'a4c1384167e1', label: 'MI_A4C1384167E1' })).toBe('mac: a4:c1:38:41:67:e1 · label: MI_A4C1384167E1');
    expect(formatDetail({ note: 'เพิ่ม a4c138ea7953 แล้ว' })).toBe('note: เพิ่ม a4:c1:38:ea:79:53 แล้ว');
  });
  it('leaves out empty values and shows Thai names for the install defaults (no "wifiSsid2: ·")', () => {
    expect(formatDetail({ wifiSsid: 'ITSC-IoT', wifiSsid2: '', mqttHost: '10.1.2.3', mqttPort: 1883 })).toBe('Wi-Fi: ITSC-IoT · MQTT broker: 10.1.2.3 · พอร์ต MQTT: 1883');
    expect(formatDetail({ id: 5, note: null, cancelled: false, n: 0 })).toBe('id: 5 · cancelled: false · n: 0');
  });
  it('remote gateway actions (t14) show their result in Thai, not "seconds: 60 · ok: true"', () => {
    expect(formatDetail({ id: 1, topic: 'sim_gw', seconds: 60, ok: true })).toBe('id: 1 · topic: sim_gw · รอบส่งค่า (วินาที): 60 · ผล: สำเร็จ');
    expect(formatDetail({ id: 1, topic: 'sim_gw', ssid: 'ITSC-IoT', keptOld: true, ok: false, error: 'no_reply' }))
      .toBe('id: 1 · topic: sim_gw · Wi-Fi: ITSC-IoT · เก็บ Wi-Fi เดิมเป็นสำรอง: ใช่ · ผล: ไม่สำเร็จ · สาเหตุ: gateway ไม่ตอบ');
  });
  it('sensor history wipe (t22) shows Thai names for the counts', () => {
    expect(formatDetail({ id: 2, mac: 'a4c138ea7953', rawRows: 120, minuteRows: 40, gateways: 1, calibrations: 0 }))
      .toBe('id: 2 · mac: a4:c1:38:ea:79:53 · ค่าดิบที่ลบ (แถว): 120 · ค่ารายนาทีที่ลบ (แถว): 40 · gateway ที่เคยได้ยิน: 1 · รอบสอบเทียบที่ลบ: 0');
  });
  it('threshold change (settings.thresholds) reads in Thai, not raw JSON with temp_min / coverage_min_pct', () => {
    expect(formatDetail({ from: { temp_min: 18, temp_max: 26, coverage_min_pct: 50 }, to: { temp_min: 18, temp_max: 27, coverage_min_pct: 40 } }))
      .toBe('เดิม: 18–26 °C, ข้อมูลขั้นต่ำ 50% · ใหม่: 18–27 °C, ข้อมูลขั้นต่ำ 40%');
    // rows written before the coverage setting existed
    expect(formatDetail({ from: { temp_min: 18, temp_max: 26 }, to: { temp_min: 19, temp_max: 26 } })).toBe('เดิม: 18–26 °C · ใหม่: 19–26 °C');
  });
  it('calibration reset (g2) keeps the old offset readable', () => {
    expect(formatDetail({ sensorId: 2, previousOffset: -0.5, discardedSessions: 3 }))
      .toBe('เซนเซอร์: #2 · offset เดิม (°C): -0.5 · รอบสอบเทียบที่ปิด: 3');
    expect(formatDetail({ sensorId: 2, previousOffset: -0.5, discardedSessions: 3 }, 'ห้อง A'))
      .toBe('เซนเซอร์: ห้อง A · offset เดิม (°C): -0.5 · รอบสอบเทียบที่ปิด: 3');
  });
  it('g8: a calibration point shows its record id as "#n", not as an ordinal "จุดที่ n"', () => {
    expect(formatDetail({ sessionId: 6, sensorId: 2, pointId: 27 }, 'ห้อง A'))
      .toBe('รอบสอบเทียบ: #6 · เซนเซอร์: ห้อง A · จุด: #27');
  });
  it('g8: an automatic calibration clean-up says why', () => {
    expect(formatDetail({ sessionId: 6, sensorId: 2, reason: 'auto: ว่างเกิน 24 ชม.' })).toBe('รอบสอบเทียบ: #6 · เซนเซอร์: #2 · เหตุผล: auto: ว่างเกิน 24 ชม.');
    // with the sensor's name (the server adds it): no raw ids
    expect(formatDetail({ sessionId: 6, sensorId: 2, reason: 'auto: ว่างเกิน 24 ชม.' }, 'a4c138ea7953'))
      .toBe('รอบสอบเทียบ: #6 · เซนเซอร์: a4:c1:38:ea:79:53 · เหตุผล: auto: ว่างเกิน 24 ชม.');
  });
  it('g7: Telegram settings, rule destination and summary changes read in Thai', () => {
    expect(formatDetail({ chatIdSet: true, adminChatIdSet: false })).toBe('กลุ่มหลัก: ตั้งค่าแล้ว · กลุ่มผู้ดูแลระบบ: ล้างแล้ว');
    expect(formatDetail({ linkBaseUrl: 'http://192.168.137.1:5173' })).toBe('ที่อยู่เว็บในลิงก์: http://192.168.137.1:5173');
    expect(formatDetail({ linkBaseUrl: 'default', summaryEnabled: true, summaryTime: '23:05', summaryTo: 'both' }))
      .toBe('ที่อยู่เว็บในลิงก์: ใช้ค่าเริ่มต้นของโปรแกรม · สรุปประจำวัน: เปิด · เวลาส่งสรุป: 23:05 · ส่งสรุปไปที่: ทั้งสองกลุ่ม');
    expect(formatDetail({ ok: true, target: 'admin' })).toBe('ผล: สำเร็จ · กลุ่มที่ทดสอบ: กลุ่มผู้ดูแลระบบ');
    expect(formatDetail({ key: 'gateway_offline', fields: ['notify_to'], notify_to: 'none' })).toContain('ส่งแจ้งเตือนไปที่: ไม่ส่ง Telegram');
  });
});
