/* ============================================================
   游资动向 iOS · K线模块
   全屏浮层：蜡烛图 + 成交量 + MA 5/10/20/30/60/120/250
   周期：1/5/15/30/60 分钟、日K、周K、月K、年K（东财 push2his）
   交互：拖动平移 · 长按十字线 · 双指缩放 · 点均线图例开关
   入口：window.__showKline(code[, name])
   ============================================================ */
(function () {
    'use strict';

    var MA_DEFS = [
        { n: 5,   color: '#ffffff' },
        { n: 10,  color: '#ffd740' },
        { n: 20,  color: '#ff6ec7' },
        { n: 30,  color: '#26c281' },
        { n: 60,  color: '#4fc3f7' },
        { n: 120, color: '#b388ff' },
        { n: 250, color: '#ff8a65' }
    ];
    var PERIODS = [
        { key: 'm1',  klt: 1,   label: '1分',  lmt: 500, count: 90 },
        { key: 'm5',  klt: 5,   label: '5分',  lmt: 500, count: 90 },
        { key: 'm15', klt: 15,  label: '15分', lmt: 500, count: 80 },
        { key: 'm30', klt: 30,  label: '30分', lmt: 500, count: 70 },
        { key: 'm60', klt: 60,  label: '60分', lmt: 500, count: 60 },
        { key: 'd',   klt: 101, label: '日K',  lmt: 600, count: 60 },
        { key: 'w',   klt: 102, label: '周K',  lmt: 600, count: 60 },
        { key: 'mo',  klt: 103, label: '月K',  lmt: 600, count: 60 },
        { key: 'y',   klt: 106, label: '年K',  lmt: 100, count: 30 }
    ];
    var UP = '#ff5252', DOWN = '#26c281';

    /* 日线缓存跨实例共享，避免同一标的重复请求 */
    var thsDaily = {};

    /* 每个实例（全屏浮层 / 页内嵌入）各自持有一套状态与画布 */
    function createInstance() {
    var S = {
        code: '', name: '', period: PERIODS[5],
        bars: [], mas: {}, show: {},
        end: 0, count: 60,
        cross: -1, loading: false, err: '',
        idx: null, src: ''      /* idx: {thscode, bk, kind} 概念/行业指数模式 */
    };
    MA_DEFS.forEach(function (m) { S.show[m.n] = true; });

    var overlay = null, canvas = null, ctx = null, infoEl = null, legendEl = null;
    var W = 0, H = 0, dpr = 1, raf = 0;
    var fetchSeq = 0, fetchCtl = null;

    /* ---------- 样式 ---------- */
    function injectCss() {
        if (document.getElementById('klCss')) return;
        var st = document.createElement('style');
        st.id = 'klCss';
        st.textContent =
            '#klOverlay{position:fixed;inset:0;z-index:40000;background:#0a0a0a;display:flex;flex-direction:column;color:#e0e0e0;font-size:13px;}' +
            '#klOverlay *{box-sizing:border-box;-webkit-tap-highlight-color:transparent;}' +
            '.kl-head{display:flex;align-items:center;gap:10px;padding:calc(8px + env(safe-area-inset-top)) 12px 6px;}' +
            '.kl-close{width:34px;height:34px;border-radius:17px;background:#1c1c1c;color:#ffb74d;font-size:17px;display:flex;align-items:center;justify-content:center;flex:none;}' +
            '.kl-title{min-width:0;flex:1;}' +
            '.kl-name{font-size:16px;font-weight:bold;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}' +
            '.kl-code{font-size:11px;color:#8a8a8a;margin-top:1px;}' +
            '.kl-price{text-align:right;flex:none;}' +
            '.kl-p{font-size:18px;font-weight:bold;}' +
            '.kl-pc{font-size:12px;margin-top:1px;}' +
            '.kl-periods{display:flex;gap:6px;padding:4px 12px 6px;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;}' +
            '.kl-periods::-webkit-scrollbar{display:none;}' +
            '.kl-pb{flex:none;padding:6px 11px;border-radius:14px;background:#1a1a1a;color:#bdbdbd;font-size:12.5px;border:1px solid #2a2a2a;}' +
            '.kl-pb.on{background:#ffd740;color:#111;font-weight:bold;border-color:#ffd740;}' +
            '.kl-legend{display:flex;flex-wrap:wrap;gap:4px 10px;padding:2px 12px 4px;font-size:11px;}' +
            '.kl-lg{white-space:nowrap;}' +
            '.kl-lg.off{opacity:.3;}' +
            '.kl-chart{position:relative;flex:1;min-height:0;margin:0 4px;}' +
            '.kl-chart canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;}' +
            '.kl-info{position:absolute;left:6px;top:6px;z-index:2;background:rgba(14,14,14,.95);border:1px solid #3a3a3a;border-radius:8px;padding:7px 10px;font-size:11.5px;line-height:1.75;display:none;pointer-events:none;max-width:75%;}' +
            '.kl-foot{padding:5px 12px calc(8px + env(safe-area-inset-bottom));font-size:10.5px;color:#6a6a6a;display:flex;justify-content:space-between;}' +
            '.kl-msg{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#9e9e9e;font-size:13px;z-index:3;padding:0 22px;text-align:center;line-height:1.7;background:rgba(10,10,10,.82);}' +
            '.kl-retry{padding:8px 22px;border-radius:16px;background:#241a06;border:1px solid #6b5220;color:#ffb74d;}';
        document.head.appendChild(st);
    }

    /* ---------- 工具 ---------- */
    function secid(code) {
        return (/^(6|9|5)/.test(code) ? '1.' : '0.') + code;
    }
    function fmtVol(v) {
        if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
        if (v >= 1e4) return (v / 1e4).toFixed(1) + '万';
        return String(Math.round(v));
    }
    function fmtAmt(v) {
        if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿';
        if (v >= 1e4) return (v / 1e4).toFixed(1) + '万';
        return String(Math.round(v));
    }
    function barDate(b, klt) {
        // b.date: "YYYY-MM-DD" 或 "YYYY-MM-DD HH:mm"
        if (klt < 100) return b.date.slice(5);           // MM-DD HH:mm
        if (klt === 103) return b.date.slice(2, 7);      // YY-MM
        if (klt === 106) return b.date.slice(0, 4);      // YYYY
        return b.date.slice(5);                          // MM-DD
    }

    /* ---------- 数据 ---------- */
    /* 日/周/月/年K 主源＝同花顺官方日线（周/月/年由日线本地聚合）；分钟级与兜底＝东财 */

    function thsFetchDaily(cacheKey, path, days) {
        if (thsDaily[cacheKey] && thsDaily[cacheKey].length) return Promise.resolve(thsDaily[cacheKey]);
        var THS = window.__YZ_THS__;
        var end = Date.now(), start = end - days * 86400000;
        return THS.get(path + '&start=' + start + '&end=' + end, 20000, 3).then(function (d) {
            var bars = [], prev = null;
            (d.item || []).forEach(function (x) {
                var c = Number(x.close_price);
                bars.push({
                    date: THS.msToDate(x.date_ms), o: Number(x.open_price), c: c,
                    h: Number(x.high_price), l: Number(x.low_price),
                    v: Number(x.volume), amt: Number(x.turnover),
                    pct: prev ? (c / prev - 1) * 100 : 0, turn: 0
                });
                prev = c;
            });
            if (!bars.length) throw new Error('官方K线为空');
            thsDaily[cacheKey] = bars;
            return bars;
        });
    }

    function groupKey(date, klt) {
        if (klt === 103) return date.slice(0, 7);          // 月 YYYY-MM
        if (klt === 106) return date.slice(0, 4);          // 年 YYYY
        /* 周：按 ISO 周（周一为界） */
        var t = new Date(date + 'T00:00:00+08:00');
        var day = (t.getUTCDay() + 6) % 7;
        var mon = new Date(t.getTime() - day * 86400000);
        return mon.toISOString().slice(0, 10);
    }
    function aggregate(daily, klt) {
        if (klt === 101) return daily;
        var out = [], cur = null, curKey = '', prevClose = null;
        daily.forEach(function (b) {
            var k = groupKey(b.date, klt);
            if (k !== curKey) {
                if (cur) { out.push(cur); prevClose = cur.c; }
                curKey = k;
                cur = { date: b.date, o: b.o, c: b.c, h: b.h, l: b.l, v: b.v, amt: b.amt, pct: 0, turn: 0, _pc: prevClose };
            } else {
                cur.c = b.c; cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l);
                cur.v += b.v; cur.amt += b.amt; cur.date = b.date;
            }
        });
        if (cur) out.push(cur);
        out.forEach(function (b) { b.pct = b._pc ? (b.c / b._pc - 1) * 100 : (b.o ? (b.c / b.o - 1) * 100 : 0); delete b._pc; });
        return out;
    }

    function applyBars(bars, p) {
        S.bars = bars;
        MA_DEFS.forEach(function (m) {
            var arr = new Array(S.bars.length), sum = 0;
            for (var i = 0; i < S.bars.length; i++) {
                sum += S.bars[i].c;
                if (i >= m.n) sum -= S.bars[i - m.n].c;
                arr[i] = i >= m.n - 1 ? sum / m.n : null;
            }
            S.mas[m.n] = arr;
        });
        S.count = Math.min(p.count, S.bars.length);
        S.end = S.bars.length;
        S.cross = -1;
        updateHead();
        renderMsg();
        draw();
    }

    function fetchKline(cb, attempt) {
        attempt = attempt || 0;
        var p = S.period;
        var seq = ++fetchSeq;
        S.loading = true; S.err = '';
        renderMsg();
        var THS = window.__YZ_THS__;
        if (THS && THS.has() && p.klt >= 101) {
            var path, days, ck;
            if (S.idx) {
                ck = S.idx.thscode;
                path = '/api/a-share-index/prices/historical?thscode=' + encodeURIComponent(S.idx.thscode) + '&interval=1d';
                days = 1825;                       /* 指数接口上限近 5 年 */
            } else {
                ck = S.code;
                path = '/api/a-share/prices/historical?thscode=' + THS.toThs(S.code) + '&interval=1d&adjust=forward';
                days = 3650;                       /* 个股接口上限近 10 年 */
            }
            thsFetchDaily(ck, path, days).then(function (daily) {
                if (seq !== fetchSeq) return;
                S.loading = false; S.src = '同花顺';
                applyBars(aggregate(daily, p.klt), p);
                if (cb) cb(true);
            }).catch(function () {
                if (seq !== fetchSeq) return;
                fetchEm(cb, attempt, seq);      /* 官方失败 → 东财兜底 */
            });
            return;
        }
        fetchEm(cb, attempt, seq);
    }

    /* 东财K线：走 JSONP（push2his 不给 CORS 头，fetch 会被浏览器拦） */
    function fetchEm(cb, attempt, seq) {
        var p = S.period;
        var sid = S.idx ? (S.idx.bk ? '90.' + S.idx.bk : '') : secid(S.code);
        if (!sid) {
            S.loading = false;
            var keyed = window.__YZ_THS__ && window.__YZ_THS__.has();
            S.err = S.idx
                ? (keyed ? '指数K线取数失败（官方接口暂时不可用或限流），点重试再试一次。'
                         : '该题材没有对应的东财板块代码，取指数K线需要同花顺 Key（「我的」→ 数据源）。')
                : '标的代码有误';
            S.bars = []; S.cross = -1; S.src = ''; updateHead(); clearChart(); renderMsg();
            if (cb) cb(false);
            return;
        }
        var url = 'https://push2his.eastmoney.com/api/qt/stock/kline/get' +
            '?secid=' + sid + '&klt=' + p.klt + '&fqt=1&lmt=' + p.lmt +
            '&end=20500101&fields1=f1,f2,f3,f4,f5,f6' +
            '&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61&_=' + Date.now();
        S.loading = true; renderMsg();
        var T = window.__YZ_TOPIC__;
        var req = (T && T.jsonp) ? T.jsonp(url, 9000)
            : fetch(url).then(function (r) { return r.json(); });
        req.then(function (j) {
            if (seq !== fetchSeq) return;
            S.loading = false;
            var d = j && j.data;
            if (!d || !d.klines || !d.klines.length) {
                S.err = '该标的暂无 ' + p.label + ' 数据';
                S.bars = []; S.cross = -1; S.src = ''; updateHead(); clearChart();
                renderMsg(); if (cb) cb(false); return;
            }
            S.name = S.name || d.name || S.code;
            S.src = '东财';
            applyBars(d.klines.map(function (line) {
                var a = line.split(',');
                return {
                    date: a[0], o: +a[1], c: +a[2], h: +a[3], l: +a[4],
                    v: +a[5], amt: +a[6], pct: +a[8], turn: +a[10]
                };
            }), p);
            if (cb) cb(true);
        }).catch(function (e) {
            if (seq !== fetchSeq) return;
            if (attempt < 1) { fetchEm(cb, attempt + 1, seq); return; }
            S.loading = false;
            var THS = window.__YZ_THS__;
            var hasKey = THS && THS.has();
            if (p.klt < 101) {
                S.err = '分钟级只有东财一个源，当前不可达（超时/被拦）。' + (S.idx ? '指数可先看日K/周K/月K。' : '日K及以上走同花顺官方，可先切过去看。');
            } else if (!hasKey) {
                S.err = 'K线加载失败：东财不可达。到「我的」→ 数据源填入同花顺 Key，日K及以上即可用官方数据。';
            } else {
                S.err = 'K线加载失败：' + (e && e.message ? e.message : '网络错误');
            }
            S.bars = []; S.cross = -1; S.src = ''; updateHead(); clearChart();
            renderMsg(); if (cb) cb(false);
        });
    }

    /* ---------- 界面 ---------- */
    function buildUI(root, periodList, withClose) {
        overlay = root;
        var head = document.createElement('div');
        head.className = 'kl-head';
        head.innerHTML =
            (withClose ? '<div class="kl-close">✕</div>' : '') +
            '<div class="kl-title"><div class="kl-name"></div><div class="kl-code"></div></div>' +
            '<div class="kl-price"><div class="kl-p"></div><div class="kl-pc"></div></div>';
        root.appendChild(head);
        if (withClose) head.querySelector('.kl-close').addEventListener('click', close);

        var periods = document.createElement('div');
        periods.className = 'kl-periods';
        periodList.forEach(function (p) {
            var b = document.createElement('div');
            b.className = 'kl-pb' + (p.key === S.period.key ? ' on' : '');
            b.textContent = p.label;
            b.setAttribute('data-key', p.key);
            b.addEventListener('click', function () {
                if (S.period.key === p.key) return;
                S.period = p;
                var all = periods.querySelectorAll('.kl-pb');
                for (var i = 0; i < all.length; i++) {
                    all[i].classList.toggle('on', all[i].getAttribute('data-key') === p.key);
                }
                fetchKline();
            });
            periods.appendChild(b);
        });
        root.appendChild(periods);

        legendEl = document.createElement('div');
        legendEl.className = 'kl-legend';
        MA_DEFS.forEach(function (m) {
            var s = document.createElement('span');
            s.className = 'kl-lg';
            s.style.color = m.color;
            s.setAttribute('data-n', m.n);
            s.textContent = 'MA' + m.n + ': —';
            s.addEventListener('click', function () {
                S.show[m.n] = !S.show[m.n];
                s.classList.toggle('off', !S.show[m.n]);
                draw();
            });
            legendEl.appendChild(s);
        });
        root.appendChild(legendEl);

        var chart = document.createElement('div');
        chart.className = 'kl-chart';
        canvas = document.createElement('canvas');
        chart.appendChild(canvas);
        infoEl = document.createElement('div');
        infoEl.className = 'kl-info';
        chart.appendChild(infoEl);
        var msg = document.createElement('div');
        msg.className = 'kl-msg';
        msg.style.display = 'none';
        chart.appendChild(msg);
        root.appendChild(chart);

        var foot = document.createElement('div');
        foot.className = 'kl-foot';
        foot.innerHTML = '<span>拖动平移 · 长按十字线 · 双指缩放</span><span class="kl-src">前复权</span>';
        root.appendChild(foot);

        ctx = canvas.getContext('2d');
        bindChartEvents(chart);
        return chart;
    }

    function buildOverlay() {
        injectCss();
        var ov = document.createElement('div');
        ov.id = 'klOverlay';
        buildUI(ov, PERIODS, true);
        document.body.appendChild(ov);
        window.addEventListener('resize', function () { if (overlay) { resize(); draw(); } });
    }

    function updateHead() {
        if (!overlay) return;
        var last = S.bars[S.bars.length - 1];
        overlay.querySelector('.kl-name').textContent = S.name;
        overlay.querySelector('.kl-code').textContent = S.code + ' · ' + S.period.label + (S.src ? ' · ' + S.src : '');
        var fs = overlay.querySelector('.kl-src');
        if (fs) fs.textContent = (S.idx ? '指数' : '前复权') + (S.src ? ' · ' + S.src : '');
        if (last) {
            var col = last.pct >= 0 ? UP : DOWN;
            var p = overlay.querySelector('.kl-p');
            p.textContent = last.c.toFixed(2);
            p.style.color = col;
            var pc = overlay.querySelector('.kl-pc');
            pc.textContent = (last.pct >= 0 ? '+' : '') + last.pct.toFixed(2) + '%';
            pc.style.color = col;
        } else {
            overlay.querySelector('.kl-p').textContent = '—';
            overlay.querySelector('.kl-pc').textContent = '';
            MA_DEFS.forEach(function (m) {
                var s = overlay.querySelector('.kl-lg[data-n="' + m.n + '"]');
                if (s) s.textContent = 'MA' + m.n + ': —';
            });
        }
    }

    function clearChart() {
        if (ctx && ctx.canvas) ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }

    function renderMsg() {
        if (!overlay) return;
        var msg = overlay.querySelector('.kl-msg');
        if (S.loading) {
            msg.style.display = 'flex';
            msg.innerHTML = '<div>加载中…</div>';
        } else if (S.err) {
            msg.style.display = 'flex';
            msg.innerHTML = '<div>' + S.err + '</div><div class="kl-retry">重试</div>';
            msg.querySelector('.kl-retry').addEventListener('click', function () { fetchKline(); });
        } else {
            msg.style.display = 'none';
        }
    }

    function updateLegend(idx) {
        if (!legendEl) return;
        var chips = legendEl.children;
        for (var i = 0; i < chips.length; i++) {
            var n = +chips[i].getAttribute('data-n');
            var v = S.mas[n] && idx >= 0 ? S.mas[n][idx] : null;
            chips[i].textContent = 'MA' + n + ': ' + (v == null ? '—' : v.toFixed(2));
        }
    }

    /* ---------- 绘制 ---------- */
    function resize() {
        var rect = canvas.parentNode.getBoundingClientRect();
        dpr = window.devicePixelRatio || 1;
        W = Math.max(50, rect.width);
        H = Math.max(50, rect.height);
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw() {
        if (!overlay || !S.bars.length) return;
        if (!W || !H) resize();
        raf = 0;
        var klt = S.period.klt;
        var count = Math.min(S.count, S.bars.length);
        var end = Math.max(count, Math.min(S.end, S.bars.length));
        var start = end - count;
        var axisH = 18, padR = 46, padT = 6;
        var chartW = W - padR;
        var priceH = Math.round((H - axisH - padT) * 0.72);
        var volTop = padT + priceH + 8;
        var volH = H - axisH - volTop - 2;
        var barW = chartW / count;
        var bodyW = Math.max(1, barW * 0.62);

        var lo = Infinity, hi = -Infinity, vmax = 0, i, b;
        for (i = start; i < end; i++) {
            b = S.bars[i];
            if (b.l < lo) lo = b.l;
            if (b.h > hi) hi = b.h;
            if (b.v > vmax) vmax = b.v;
        }
        MA_DEFS.forEach(function (m) {
            if (!S.show[m.n]) return;
            var arr = S.mas[m.n];
            for (var j = start; j < end; j++) {
                var v = arr[j];
                if (v == null) continue;
                if (v < lo) lo = v;
                if (v > hi) hi = v;
            }
        });
        if (!(hi > lo)) { hi = lo + 1; }
        var pad = (hi - lo) * 0.05;
        lo -= pad; hi += pad;
        function py(v) { return padT + (hi - v) / (hi - lo) * priceH; }
        function vy(v) { return volTop + volH - (vmax ? v / vmax * volH : 0); }

        ctx.clearRect(0, 0, W, H);

        /* 网格与价格刻度 */
        ctx.font = '10px sans-serif';
        ctx.textBaseline = 'middle';
        for (i = 0; i <= 4; i++) {
            var gv = hi - (hi - lo) * i / 4;
            var gy = py(gv);
            ctx.strokeStyle = '#1e1e1e';
            ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(chartW, gy); ctx.stroke();
            ctx.fillStyle = '#7a7a7a';
            ctx.textAlign = 'left';
            ctx.fillText(gv.toFixed(2), chartW + 4, gy);
        }
        /* 成交量刻度 */
        ctx.fillStyle = '#7a7a7a';
        ctx.fillText(fmtVol(vmax), chartW + 4, volTop + 5);
        ctx.strokeStyle = '#1e1e1e';
        ctx.strokeRect(0, volTop, chartW, volH);

        /* 蜡烛 + 量柱 */
        for (i = start; i < end; i++) {
            b = S.bars[i];
            var x = (i - start) * barW + barW / 2;
            var up = b.c >= b.o;
            var col = up ? UP : DOWN;
            ctx.strokeStyle = col;
            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(x, py(b.h)); ctx.lineTo(x, py(b.l));
            ctx.stroke();
            var yO = py(b.o), yC = py(b.c);
            var top = Math.min(yO, yC);
            var hgt = Math.max(1, Math.abs(yO - yC));
            ctx.fillRect(x - bodyW / 2, top, bodyW, hgt);
            ctx.fillRect(x - bodyW / 2, vy(b.v), bodyW, volTop + volH - vy(b.v));
        }

        /* 均线 */
        MA_DEFS.forEach(function (m) {
            if (!S.show[m.n]) return;
            var arr = S.mas[m.n];
            ctx.strokeStyle = m.color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            var began = false;
            for (var j = start; j < end; j++) {
                var v = arr[j];
                if (v == null) continue;
                var x = (j - start) * barW + barW / 2;
                if (!began) { ctx.moveTo(x, py(v)); began = true; }
                else ctx.lineTo(x, py(v));
            }
            ctx.stroke();
        });
        ctx.lineWidth = 1;

        /* 时间轴 */
        ctx.fillStyle = '#7a7a7a';
        var ty = H - axisH / 2;
        ctx.textAlign = 'left';
        ctx.fillText(barDate(S.bars[start], klt), 2, ty);
        ctx.textAlign = 'center';
        ctx.fillText(barDate(S.bars[Math.floor((start + end - 1) / 2)], klt), chartW / 2, ty);
        ctx.textAlign = 'right';
        ctx.fillText(barDate(S.bars[end - 1], klt), chartW - 2, ty);

        /* 十字线 */
        if (S.cross >= start && S.cross < end) {
            b = S.bars[S.cross];
            var cx = (S.cross - start) * barW + barW / 2;
            var cy = py(b.c);
            ctx.strokeStyle = '#8a8a8a';
            ctx.setLineDash([4, 3]);
            ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, volTop + volH); ctx.stroke();
            ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(chartW, cy); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#ffd740';
            ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, Math.PI * 2); ctx.fill();
            /* 右侧价格标签 */
            ctx.fillStyle = '#241a06';
            ctx.fillRect(chartW, cy - 8, padR, 16);
            ctx.fillStyle = '#ffd740';
            ctx.textAlign = 'left';
            ctx.fillText(b.c.toFixed(2), chartW + 4, cy);
            showInfo(b);
            updateLegend(S.cross);
        } else {
            infoEl.style.display = 'none';
            updateLegend(end - 1);
        }
    }

    function showInfo(b) {
        var col = b.pct >= 0 ? UP : DOWN;
        infoEl.innerHTML =
            '<div style="color:#fff">' + b.date + '</div>' +
            '<div>开 ' + b.o.toFixed(2) + '　收 <span style="color:' + col + '">' + b.c.toFixed(2) + '</span></div>' +
            '<div>高 ' + b.h.toFixed(2) + '　低 ' + b.l.toFixed(2) + '</div>' +
            '<div>涨跌 <span style="color:' + col + '">' + (b.pct >= 0 ? '+' : '') + b.pct.toFixed(2) + '%</span>　换手 ' + (b.turn ? b.turn.toFixed(2) + '%' : '—') + '</div>' +
            '<div>量 ' + fmtVol(b.v) + '手　额 ' + fmtAmt(b.amt) + '</div>';
        infoEl.style.display = 'block';
    }

    function scheduleDraw() {
        if (!raf) raf = requestAnimationFrame(draw);
    }

    /* ---------- 手势 ---------- */
    function bindChartEvents(chart) {
        var sx = 0, sy = 0, sEnd = 0, moved = false, crossing = false;
        var longTimer = null, pinch = null;

        function idxAt(clientX) {
            var rect = canvas.getBoundingClientRect();
            var count = Math.min(S.count, S.bars.length);
            var end = Math.max(count, Math.min(S.end, S.bars.length));
            var start = end - count;
            var chartW = W - 46;
            var i = start + Math.floor((clientX - rect.left) / (chartW / count));
            return Math.max(start, Math.min(end - 1, i));
        }

        chart.addEventListener('touchstart', function (e) {
            e.stopPropagation();
            if (e.touches.length === 2) {
                clearTimeout(longTimer);
                var dx = e.touches[0].clientX - e.touches[1].clientX;
                var dy = e.touches[0].clientY - e.touches[1].clientY;
                pinch = { dist: Math.sqrt(dx * dx + dy * dy), count: S.count };
                crossing = false; S.cross = -1;
                return;
            }
            if (e.touches.length !== 1) return;
            sx = e.touches[0].clientX; sy = e.touches[0].clientY;
            sEnd = S.end; moved = false; crossing = false;
            clearTimeout(longTimer);
            longTimer = setTimeout(function () {
                if (moved || pinch) return;
                crossing = true;
                S.cross = idxAt(sx);
                scheduleDraw();
            }, 300);
        }, { passive: true });

        chart.addEventListener('touchmove', function (e) {
            e.preventDefault();
            e.stopPropagation();
            if (pinch && e.touches.length === 2) {
                var dx = e.touches[0].clientX - e.touches[1].clientX;
                var dy = e.touches[0].clientY - e.touches[1].clientY;
                var d = Math.sqrt(dx * dx + dy * dy);
                if (d > 10) {
                    var c = Math.round(pinch.count * pinch.dist / d);
                    S.count = Math.max(20, Math.min(Math.min(160, S.bars.length), c));
                    S.end = Math.max(S.count, Math.min(S.end, S.bars.length));
                    scheduleDraw();
                }
                return;
            }
            if (e.touches.length !== 1) return;
            var mx = e.touches[0].clientX - sx;
            var my = e.touches[0].clientY - sy;
            if (Math.abs(mx) > 8 || Math.abs(my) > 8) { moved = true; clearTimeout(longTimer); }
            if (crossing) {
                S.cross = idxAt(e.touches[0].clientX);
                scheduleDraw();
                return;
            }
            if (moved && S.bars.length) {
                var count = Math.min(S.count, S.bars.length);
                var chartW = W - 46;
                var shift = Math.round(mx / (chartW / count));
                S.end = Math.max(count, Math.min(S.bars.length, sEnd + shift));
                scheduleDraw();
            }
        }, { passive: false });

        chart.addEventListener('touchend', function (e) {
            e.stopPropagation();
            clearTimeout(longTimer);
            if (e.touches.length === 0) {
                pinch = null;
                if (crossing) { crossing = false; S.cross = -1; scheduleDraw(); }
            }
        }, { passive: true });

        /* 桌面调试：鼠标拖动平移 + 双击十字线 */
        var mDown = false, mSx = 0, mEnd = 0;
        chart.addEventListener('mousedown', function (e) { mDown = true; mSx = e.clientX; mEnd = S.end; });
        chart.addEventListener('mousemove', function (e) {
            if (!mDown || !S.bars.length) return;
            var count = Math.min(S.count, S.bars.length);
            var shift = Math.round((e.clientX - mSx) / ((W - 46) / count));
            S.end = Math.max(count, Math.min(S.bars.length, mEnd + shift));
            scheduleDraw();
        });
        window.addEventListener('mouseup', function () { mDown = false; });
        chart.addEventListener('dblclick', function (e) {
            S.cross = S.cross >= 0 ? -1 : idxAt(e.clientX);
            scheduleDraw();
        });
    }

    /* ---------- 开关 ---------- */
    function markPeriods() {
        if (!overlay) return;
        var all = overlay.querySelectorAll('.kl-pb');
        for (var i = 0; i < all.length; i++) {
            all[i].classList.toggle('on', all[i].getAttribute('data-key') === S.period.key);
        }
    }
    /* open(code, name)                         个股
       open(code, name, {thscode, bk, kind})    概念/行业指数 */
    function open(code, name, opts) {
        opts = opts || {};
        var isIdx = !!(opts.thscode || opts.bk);
        if (!isIdx) {
            code = String(code || '').replace(/\D/g, '');
            if (code.length !== 6) return;
        }
        if (!overlay) buildOverlay();
        overlay.style.display = 'flex';
        S.idx = isIdx ? { thscode: opts.thscode || '', bk: opts.bk || '', kind: opts.kind || '' } : null;
        S.code = isIdx ? (opts.thscode || opts.bk) : code;
        S.name = name || S.code;
        if (isIdx) S.period = PERIODS[5];        /* 指数默认日K */
        S.bars = []; S.mas = {}; S.err = ''; S.src = '';
        markPeriods();
        overlay.querySelector('.kl-name').textContent = S.name || S.code;
        overlay.querySelector('.kl-code').textContent = S.code + ' · ' + S.period.label + (isIdx ? ' · 指数' : '');
        overlay.querySelector('.kl-p').textContent = '';
        overlay.querySelector('.kl-pc').textContent = '';
        clearChart();
        resize();
        fetchKline();
        try { document.body.style.overflow = 'hidden'; } catch (e) {}
    }
    function close() {
        if (overlay) overlay.style.display = 'none';
        S.cross = -1;
        try { document.body.style.overflow = ''; } catch (e) {}
    }

    /* 页内嵌入：直接把K线画在给定容器里，不用浮层 */
    function mount(host, code, name, opts) {
        opts = opts || {};
        var isIdx = !!(opts.thscode || opts.bk);
        if (!isIdx) {
            code = String(code || '').replace(/\D/g, '');
            if (code.length !== 6) return null;
        }
        injectCss();
        host.innerHTML = '';
        host.classList.add('kl-embed');
        S.idx = isIdx ? { thscode: opts.thscode || '', bk: opts.bk || '', kind: opts.kind || '' } : null;
        S.code = isIdx ? (opts.thscode || opts.bk) : code;
        S.name = name || S.code;
        S.period = PERIODS[5];
        S.bars = []; S.mas = {}; S.err = ''; S.src = ''; S.cross = -1;
        var list = isIdx ? PERIODS.filter(function (p) { return p.klt >= 101; }) : PERIODS;
        buildUI(host, list, false);
        overlay.querySelector('.kl-name').textContent = S.name;
        overlay.querySelector('.kl-code').textContent = S.code + ' · ' + S.period.label + (isIdx ? ' · 指数' : '');
        resize();
        fetchKline();
        var onR = function () {
            if (!document.body.contains(host)) { window.removeEventListener('resize', onR); return; }
            resize(); draw();
        };
        window.addEventListener('resize', onR);
        return { refresh: function () { resize(); fetchKline(); } };
    }

    return { open: open, close: close, mount: mount };
    }

    var full = null;
    window.__showKline = function (code, name, opts) {
        if (!full) full = createInstance();
        full.open(code, name, opts);
    };
    window.__closeKline = function () { if (full) full.close(); };
    /* __embedKline(host, code, name, opts) → 页内K线，返回 {refresh} */
    window.__embedKline = function (host, code, name, opts) {
        if (!host) return null;
        return createInstance().mount(host, code, name, opts);
    };
})();
