/**
 * KitchenPage.jsx — The Back Kitchen, the 3D poker table.
 *
 * The 3D game lives in public/back-kitchen and runs inside a frame, so its styles
 * and its 5 MB of models never touch the rest of the site. This page gives it a
 * connection to the game server and keeps the table code in the address bar, which
 * makes the address itself the invite link.
 */
import { useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { kitchenLine } from '../lib/kitchenLine';

export default function KitchenPage({ ready }) {
  const { code } = useParams();
  const navigate = useNavigate();
  const line = useRef(null);
  const firstCode = useRef(code);

  useEffect(() => () => line.current?.hangUp(), []);

  function openDoor(event) {
    const view = event.target.contentWindow?.Kitchen;
    if (!view?.connect) return;
    line.current?.hangUp();
    line.current = kitchenLine({
      view,
      onTable: (c) => navigate(c ? `/poker/kitchen/${c}` : '/poker/kitchen', { replace: true }),
      onExit: () => navigate('/poker'),
    });
    view.connect(line.current);
    if (firstCode.current) view.enter(firstCode.current.toUpperCase());
  }

  return (
    <div data-page="poker-table" style={{ position: 'fixed', inset: 0, zIndex: 900, background: '#0c0806' }}>
      {/* New players pick a username first, in the pop-up that App shows over this page. */}
      {ready && <iframe
        title="The Back Kitchen"
        src="/back-kitchen/index.html#online"
        onLoad={openDoor}
        allow="autoplay; clipboard-write; web-share"
        style={{ width: '100%', height: '100%', border: 0, display: 'block' }}
      />}
    </div>
  );
}
