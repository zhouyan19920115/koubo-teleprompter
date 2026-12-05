window.__ModuleLoader__.load({
  id: '@local/teleprompter-ui',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /* 本机桥地址：改端口时同步改这里，或设置 TELEPROMPTER_URL 后重启宿主 */
    const BASE = 'http://127.0.0.1:8791';
    const PAGE = BASE + '/';

    const ACCENT = '#FFC53D';
    const ACCENT_HOVER = '#FFD15C';
    const ACCENT_EDGE = '#E8A93B';
    const ON_ACCENT = '#17171a';

    /* 提词器小图标：屏幕 + 两行字 + 播放键 */
    function PrompterIcon() {
      return h('svg', {
        width: 15, height: 15, viewBox: '0 0 24 24', 'aria-hidden': true,
        style: { display: 'block', flex: '0 0 auto' },
      },
        h('rect', { x: 2.5, y: 4.5, width: 19, height: 15, rx: 3, fill: 'none', stroke: 'currentColor', strokeWidth: 2.2 }),
        h('path', { d: 'M6.5 9.5h11M6.5 13h8', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' }),
        h('path', { d: 'M15.4 15.9l4.4 2.2-4.4 2.2z', fill: 'currentColor' }),
      );
    }

    function StatusDot(props) {
      const color = props.phase === 'online' ? 'var(--dsw-alias-state-success-primary, #16c98d)'
        : props.phase === 'offline' ? 'var(--dsw-alias-state-error-primary, #ff5c49)'
          : 'var(--dsw-alias-label-dimmed, #9aa0a6)';
      return h('span', {
        'aria-hidden': true,
        style: {
          width: 8, height: 8, borderRadius: '50%', background: color, display: 'inline-block',
          boxShadow: props.pulse ? '0 0 0 3px color-mix(in srgb, ' + color + ' 26%, transparent)' : 'none',
          flex: '0 0 auto',
        },
      });
    }

    function rowStyle(extra) {
      return Object.assign({
        display: 'flex', alignItems: 'center', gap: 8, minHeight: 26,
        fontSize: 12.5, lineHeight: 1.5,
        color: 'var(--dsw-alias-text-primary, currentColor)',
      }, extra || {});
    }

    function actionBtn(primary, extra) {
      return Object.assign({
        height: 28, padding: '0 12px', borderRadius: 7, cursor: 'pointer',
        fontSize: 12.5, fontWeight: 600, font: 'inherit',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6,
        border: primary ? '1px solid ' + ACCENT_EDGE : '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))',
        background: primary ? ACCENT : 'transparent',
        color: primary ? ON_ACCENT : 'var(--dsw-alias-text-primary, currentColor)',
      }, extra || {});
    }

    function TeleprompterEntry() {
      const [open, setOpen] = React.useState(false);
      const [hover, setHover] = React.useState(false);
      const [health, setHealth] = React.useState({ phase: 'checking', page: false, lan: '', lanList: [] });
      const [copied, setCopied] = React.useState('');
      const rootRef = React.useRef(null);

      /* 状态探测：面板关着也在跑，按钮上的小圆点才有意义 */
      React.useEffect(function () {
        let alive = true;
        let timer = null;
        function check() {
          fetch(BASE + '/api/health', { cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              if (!alive) return;
              setHealth({
                phase: j && j.ok ? 'online' : 'offline',
                page: !!(j && j.page),
                lan: (j && j.lan) || '',
                lanList: (j && j.lanList && j.lanList.length) ? j.lanList : ((j && j.lan) ? [j.lan] : []),
              });
            })
            .catch(function () {
              if (alive) setHealth({ phase: 'offline', page: false, lan: '', lanList: [] });
            });
        }
        check();
        timer = setInterval(check, 10000);
        return function () { alive = false; clearInterval(timer); };
      }, []);

      /* 点外面 / Esc 关闭 */
      React.useEffect(function () {
        if (!open) return;
        function onDown(e) {
          if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
        }
        function onKey(e) { if (e.key === 'Escape') setOpen(false); }
        document.addEventListener('pointerdown', onDown, true);
        document.addEventListener('keydown', onKey);
        return function () {
          document.removeEventListener('pointerdown', onDown, true);
          document.removeEventListener('keydown', onKey);
        };
      }, [open]);

      function flash(tag) {
        setCopied(tag);
        setTimeout(function () { setCopied(''); }, 1500);
      }

      function copy(text, tag) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { flash(tag); }).catch(function () { flash('fail'); });
        } else {
          flash('fail');
        }
      }

      const online = health.phase === 'online';
      const phaseText = health.phase === 'checking' ? '正在连本机桥…' : online ? (health.page ? '在线 · 页面正常' : '在线 · 页面缺失') : '离线 · 先启动提词器';

      const panel = open ? h('div', {
        role: 'dialog',
        'aria-label': '口播提词器',
        style: {
          position: 'absolute', bottom: 'calc(100% + 10px)', left: 0, zIndex: 40,
          width: 336, padding: 14, borderRadius: 12, boxSizing: 'border-box',
          background: 'var(--dsw-alias-bg-layer-2, #1f1f23)',
          border: '1px solid var(--dsw-alias-border-l2, rgba(127,127,127,.35))',
          boxShadow: '0 12px 32px rgba(0,0,0,.22)',
          color: 'var(--dsw-alias-text-primary, currentColor)',
        },
      },
        /* 标题 */
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 } },
          h('span', { style: { display: 'inline-flex', color: ACCENT } }, h(PrompterIcon)),
          h('span', { style: { fontWeight: 700, fontSize: 13.5 } }, '口播提词器'),
          h('button', {
            type: 'button',
            'aria-label': '关闭',
            onClick: function () { setOpen(false); },
            style: {
              marginLeft: 'auto', width: 22, height: 22, borderRadius: 6, border: 'none',
              background: 'transparent', color: 'var(--dsw-alias-label-dimmed, inherit)',
              cursor: 'pointer', fontSize: 15, lineHeight: '20px',
            },
          }, '×'),
        ),

        /* 桥状态 */
        h('div', { style: rowStyle({ gap: 8, marginBottom: 6 }) },
          h(StatusDot, { phase: health.phase, pulse: online }),
          h('span', { style: { fontWeight: 600 } }, phaseText),
          h('span', {
            style: { marginLeft: 'auto', fontSize: 11.5, color: 'var(--dsw-alias-label-dimmed, inherit)' },
            title: '由 MCP 进程自动拉起的本机桥（127.0.0.1:8791）',
          }, '8791'),
        ),

        /* 地址 */
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0',
            padding: '7px 9px', borderRadius: 8,
            background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.12))',
            border: '1px solid var(--dsw-alias-border-l1, transparent)',
            fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 12,
          },
        },
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, PAGE),
          h('button', {
            type: 'button',
            onClick: function () { copy(PAGE, 'page'); },
            title: '复制本机地址',
            style: actionBtn(false, { height: 22, padding: '0 8px', fontSize: 11.5, marginLeft: 'auto', flex: '0 0 auto' }),
          }, copied === 'page' ? '已复制' : '复制'),
        ),

        /* 手机地址：可能同时有 WiFi 和电脑热点，全列出来 */
        h('div', { style: { marginBottom: 10 } },
          h('div', { style: { color: 'var(--dsw-alias-label-dimmed, inherit)', fontSize: 12, marginBottom: 4 } },
            '手机打开（和电脑同一网络，能打开哪个用哪个）'),
          (health.lanList && health.lanList.length)
            ? h('div', null,
              health.lanList.map(function (ip, idx) {
                const url = 'http://' + ip + ':8791/';
                return h('div', {
                  key: ip,
                  style: {
                    fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                    fontSize: 11.5, cursor: 'pointer', padding: '2px 0',
                    color: 'var(--dsw-alias-text-primary, inherit)',
                  },
                  onClick: function () { copy(url, 'lan' + idx); },
                  title: '点一下复制',
                }, (copied === 'lan' + idx ? '已复制 ' : '') + url);
              })
            )
            : h('div', {
              style: { fontSize: 11.5, color: 'var(--dsw-alias-label-dimmed, inherit)' },
            }, online ? '未获取到局域网地址' : '—'),
        ),

        /* 操作 */
        h('div', { style: { display: 'flex', gap: 8, marginTop: 4 } },
          h('button', {
            type: 'button',
            onClick: function () { window.open(PAGE, '_blank', 'noopener'); },
            style: actionBtn(true, { flex: 1, height: 30 }),
          }, '打开提词器'),
          h('button', {
            type: 'button',
            onClick: function () { window.location.reload(); },
            style: actionBtn(false, { height: 30 }),
            title: '重新载入 DSH 页面',
          }, '刷新页面'),
        ),

        /* 脚注 */
        h('div', {
          style: {
            marginTop: 10, paddingTop: 9, fontSize: 11.5, lineHeight: 1.55,
            borderTop: '1px solid var(--dsw-alias-border-l1, rgba(127,127,127,.2))',
            color: 'var(--dsw-alias-label-dimmed, inherit)',
          },
        },
          online
            ? '稿子可以拖进来，也可以让 AI 直接推：「把稿子推到提词器」。'
            : '桥没起来：重启一次 DSH，或手动跑 node 启动提词器桥。',
        ),
      ) : null;

      return h('div', {
        ref: rootRef,
        style: { position: 'relative', display: 'inline-flex' },
      },
        h('button', {
          type: 'button',
          onClick: function () { setOpen(function (v) { return !v; }); },
          onMouseEnter: function () { setHover(true); },
          onMouseLeave: function () { setHover(false); },
          onKeyDown: function (e) { if (e.key === 'Escape') setOpen(false); },
          'aria-expanded': open ? 'true' : 'false',
          'aria-haspopup': 'dialog',
          title: '口播提词器：状态、地址、一键打开',
          style: {
            display: 'inline-flex', alignItems: 'center', gap: 6,
            height: 30, padding: '0 12px', borderRadius: 8, cursor: 'pointer',
            border: '1px solid ' + ACCENT_EDGE,
            background: hover || open ? ACCENT_HOVER : ACCENT,
            color: ON_ACCENT, font: 'inherit', fontSize: 12.5, fontWeight: 700, lineHeight: 1,
            boxShadow: '0 1px 2px rgba(0,0,0,.18)',
          },
        },
          h(PrompterIcon),
          h('span', null, '提词器'),
          h(StatusDot, { phase: health.phase, pulse: online }),
        ),
        panel,
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', function () {
          return ctx.slots.register({
            name: 'conversation.composer.dock',
            id: 'teleprompter-open',
            order: 3,
          }, TeleprompterEntry);
        });
      },
    };
  },
});