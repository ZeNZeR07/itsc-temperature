import { useEffect, useState } from 'react';
import { apiFetch } from '../../api.js';
import { errorMessage } from '../../lib/errors.js';
import PageHeader from '../../components/PageHeader.jsx';
import LoadingState from '../../components/LoadingState.jsx';
import Notice from '../../components/Notice.jsx';
import StatusBadge from '../../components/StatusBadge.jsx';
import GroupsCard from './telegram/GroupsCard.jsx';
import LinkCard from './telegram/LinkCard.jsx';
import SummaryCard from './telegram/SummaryCard.jsx';

export default function TelegramPage() {
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    apiFetch('/api/notifier/settings')
      .then(setInfo)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  return (
    <div className="space-y-4">
      <PageHeader title="Telegram" description="กลุ่ม Telegram ที่จะรับการแจ้งเตือนเหตุการณ์ ลิงก์ในข้อความ และสรุปประจำวัน" />
      {error && <Notice tone="error">{error}</Notice>}
      {info === null ? (
        !error && <LoadingState />
      ) : (
        <>
          <section className="bg-white rounded-xl shadow p-4">
            <ul className="text-sm space-y-1">
              <li className="flex items-center gap-2">
                <StatusBadge tone={info.tokenConfigured ? 'ok' : 'danger'}>{info.tokenConfigured ? 'พร้อม' : 'ยังไม่พร้อม'}</StatusBadge>
                <span>{info.tokenConfigured ? 'ตั้งค่า token แล้ว' : 'ยังไม่ได้ตั้งค่า token (TELEGRAM_BOT_TOKEN ใน .env)'}</span>
              </li>
              <li>{`ข้อความค้างในคิว: ${info.pending}`}</li>
            </ul>
          </section>
          <GroupsCard info={info} onInfo={setInfo} />
          <LinkCard info={info} onInfo={setInfo} />
          <SummaryCard info={info} onInfo={setInfo} />
        </>
      )}
    </div>
  );
}
