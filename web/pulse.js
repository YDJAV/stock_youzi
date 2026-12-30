/* ============================================================
   游资动向 · 情绪温度计 / 同花顺三池 / 监管异动警示 (1.17.1)
   数据：同花顺官方金融数据API（需本机 Key）
     - calendar/trading-days  交易日历（盘前/凌晨自动定位最近交易日）
     - limit-up-statistics    封板率 / 打开家数 / 各档晋级率 / 精确连板
     - limit-up-pool          涨停池（涨停时间 / 开板次数 / 涨停原因 / 封单额）
     - limit-break-pool       炸板池（首封/末封 / 开板次数 / 换手 / 成交额）
     - limit-down-pool        跌停池（首跌/末跌 / 换手）
     - abnormal-monitor-list  严重异动 / 重点监控
     - anomaly-analysis-list  当日个股异动原因与关键词
     - meta/tickers/list      全 A 股代码表（补齐异动监控缺失的股票名称）
   本模块只读官方数据，不参与股票池打分；监管警示为红色提示。
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    var THS = window.__YZ_THS__;
    if (!T || !THS) return;

    var LS_DATA = 'yz_pulse_data_';
    var LS_SCORE = 'yz_pulse_score_';
    var LS_CAL = 'yz_pulse_cal_';
    var LS_NAMES = 'yz_pulse_names_v1';
    var LEVELS = [
        { key: 'ice',  name: '冰点', cls: 'pls-t-ice',  bg: 'pls-bg-ice',  pos: '空仓 / ≤1成',
          tip: '涨停稀疏、亏钱效应明显，等待右侧转强信号，不急于出手。' },
        { key: 'fix',  name: '修复', cls: 'pls-t-fix',  bg: 'pls-bg-fix',  pos: '轻仓 1~2成',
          tip: '情绪从冰点回暖，轻仓试错，优先看率先回封与晋级标的。' },
        { key: 'main', name: '主升', cls: 'pls-t-main', bg: 'pls-bg-main', pos: '积极 3~6成',
          tip: '封板率与晋级率同步走强，围绕主攻题材参与，留意高潮次日分歧。' },
        { key: 'div',  name: '分歧', cls: 'pls-t-div',  bg: 'pls-bg-div',  pos: '控仓 2~4成',
          tip: '高位分歧或晋级率回落，去弱留强，不追后排与炸板回封。' },
        { key: 'ebb',  name: '退潮', cls: 'pls-t-ebb',  bg: 'pls-bg-ebb',  pos: '防守 ≤1成',
          tip: '炸板/跌停放大、高度断层，管住手先保本金，等下一轮冰点。' }
    ];
    var BOARD_LEVELS = [['one', '首板'], ['two', '2板'], ['three', '3板'], ['four', '4板'], ['five_plus', '5板+']];

    var state = {
        date: '', loading: false, error: '', at: '',
        stat: null, up: [], brk: [], down: [], mon: {}, anom: {},
        poolTab: 'up', filter: '', sortIdx: {}, temp: null, tried: false, monAll: false
    };
    var SORTS = {
        up:  [['continue_day_cnt', '连板高→低'], ['seal_money', '封单大→小'], ['limit_up_time', '封板早→晚']],
        brk: [['open_times', '开板多→少'], ['price_change_ratio_pct', '涨幅高→低'], ['turnover', '成交额大→小']],
        down:[['last_limit_time', '末跌晚→早'], ['first_limit_time', '首跌晚→早'], ['turnover_ratio_pct', '换手高→低']]
    };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }
    function codeOf(thscode) { return String(thscode || '').split('.')[0].replace(/\D/g, ''); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }
    function dateMs(d) { var p = String(d).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) - 8 * 3600000; }
    function fmtDate(ms) {
        if (!ms) return '';
        return new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 10);
    }
    function fmtMoney(v) {
        var n = Number(v);
        if (!isFinite(n) || n <= 0) return '—';
        if (n >= 1e8) return (n / 1e8).toFixed(2) + '亿';
        if (n >= 1e4) return (n / 1e4).toFixed(0) + '万';
        return n.toFixed(0);
    }
    /* ---------- 交易日口径：盘前 / 凌晨 / 周末自动定位最近交易日 ---------- */
    function shanghaiNow() {
        var d = new Date(Date.now() + 8 * 3600000);
        return {
            date: d.getUTCFullYear() + '-' + T.pad(d.getUTCMonth() + 1) + '-' + T.pad(d.getUTCDate()),
            minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
            dow: d.getUTCDay()
        };
    }
    function shiftDay(dateStr, delta) {
        var p = String(dateStr).split('-');
        var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) + delta * 86400000);
        return d.getUTCFullYear() + '-' + T.pad(d.getUTCMonth() + 1) + '-' + T.pad(d.getUTCDate());
    }
    function localPrevTradeDate(from) {
        var d = shiftDay(from, -1), p, dow;
        while (true) {
            p = d.split('-');
            dow = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();
            if (dow !== 0 && dow !== 6) return d;
            d = shiftDay(d, -1);
        }
    }
    function cachedCal() { return T.readJSON(LS_CAL, null); }
    function fetchTradeCal() {
        var now = shanghaiNow(), c = cachedCal();
        if (c && c.date === now.date && c.days && c.days.length) return Promise.resolve(c.days);
        if (!THS.has()) return Promise.resolve((c && c.days) || []);
        return THS.get('/api/a-share/calendar/trading-days', 15000, 0).then(function (d) {
            /* 官方返回 yyyyMMdd（如 20261228），统一成 yyyy-MM-dd 便于比较 */
            var days = ((d && d.item) || []).map(function (x) {
                var s = String(x && x.date || '');
                if (/^\d{8}$/.test(s)) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
                if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
                return x && x.date_ms ? fmtDate(x.date_ms) : '';
            }).filter(function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); }).sort();
            if (days.length) T.writeJSON(LS_CAL, { date: now.date, days: days });
            return days;
        }).catch(function () { return (c && c.days) || []; });
    }
    function prevTradeFrom(days, before) {
        for (var i = (days || []).length - 1; i >= 0; i--) {
            if (days[i] < before) return days[i];
        }
        return localPrevTradeDate(before);
    }
    /* 9:15 后取当日（盘中实时），凌晨 / 盘前 / 周末取上一交易日 */
    function recentTradeDate(days) {
        var now = shanghaiNow();
        days = days || (cachedCal() && cachedCal().days) || [];
        var isTradeDay = days.length ? days.indexOf(now.date) >= 0 : (now.dow !== 0 && now.dow !== 6);
        if (isTradeDay && now.minutes >= 9 * 60 + 15) return now.date;
        return prevTradeFrom(days, now.date);
    }
    function prevTradeDate() {
        var days = (cachedCal() && cachedCal().days) || [];
        return prevTradeFrom(days, recentTradeDate(days));
    }
    function targetDate() { return state.date || recentTradeDate(); }

    /* ---------- 数据加载（单接口失败降级，不拖垮整体） ---------- */
    function fetchPool(path, date, extra) {
        var q = '?date_ms=' + dateMs(date) + '&page=1&size=200' + (extra || '');
        return THS.get(path + q, 18000).then(function (d) {
            var items = (d && d.item) || [];
            var pg = (d && d.pagination) || {};
            var pages = Math.min(Number(pg.pages) || 1, 3);
            if (pages <= 1) return items;
            var pageList = [], extraItems = [];
            for (var p = 2; p <= pages; p++) pageList.push(p);
            return T.eachLimit(pageList, 2, function (p) {
                return THS.get(path + '?date_ms=' + dateMs(date) + '&page=' + p + '&size=200' + (extra || ''), 15000)
                    .then(function (dd) { (dd && dd.item || []).forEach(function (x) { extraItems.push(x); }); })
                    .catch(function () {});
            }).then(function () { return items.concat(extraItems); });
        });
    }
    /* 官方异动监控接口的 name 常为空，用全 A 股代码表补齐名称（每日缓存一次） */
    function loadNameMap() {
        var c = T.readJSON(LS_NAMES, null), today = shanghaiNow().date;
        if (c && c.date === today && c.map) return Promise.resolve(c.map);
        if (!THS.has()) return Promise.resolve({});
        return THS.get('/api/meta/tickers/list?asset_type=a-share&limit=10000&offset=0', 20000, 0).then(function (d) {
            var items = (d && d.item) || [], map = {};
            items.forEach(function (x) { if (x.ticker && x.name) map[String(x.ticker)] = String(x.name); });
            if (items.length >= 10000) {
                return THS.get('/api/meta/tickers/list?asset_type=a-share&limit=10000&offset=10000', 20000, 0)
                    .then(function (d2) {
                        ((d2 && d2.item) || []).forEach(function (x) { if (x.ticker && x.name) map[String(x.ticker)] = String(x.name); });
                        return map;
                    }).catch(function () { return map; });
            }
            if (Object.keys(map).length) T.writeJSON(LS_NAMES, { date: today, map: map });
            return map;
        }).catch(function () { return {}; });
    }
    function fetchMonitors() {
        var out = {}, all = [];
        function page(st, pn) {
            return THS.get('/api/a-share/special-data/abnormal-monitor-list?state=' + st + '&page=' + pn + '&size=30', 15000)
                .then(function (d) {
                    (d && d.item || []).forEach(function (x) { all.push(x); });
                    var pg = (d && d.pagination) || {};
                    if (st === 'current' && pg.has_next && pn < 5) return page(st, pn + 1);
                }).catch(function () {});
        }
        return Promise.all([page('current', 1).then(function () { return page('history', 1); }), loadNameMap()])
            .then(function (r) {
                var nameMap = r[1] || {};
                var todayMs = Date.now();
                all.forEach(function (x) {
                    var code = codeOf(x && x.thscode);
                    if (!code) return;
                    if (x.end_date_ms && Number(x.end_date_ms) < todayMs) return;  /* 已结束的历史监控不提示 */
                    var severe = Number(x.monitor_type) === 1 || Number(x.monitor_type) === 2 || /严重异动/.test(String(x.monitor_label || ''));
                    var cur = out[code], nm = String((x && x.name) || nameMap[code] || '');
                    if (!cur || (severe && cur.level !== 'severe')) {
                        out[code] = {
                            level: severe ? 'severe' : 'watch',
                            label: severe ? '严重异动' : '重点监控',
                            name: nm || (cur && cur.name) || '',
                            start: fmtDate(x.start_date_ms), end: fmtDate(x.end_date_ms)
                        };
                    } else if (nm && !cur.name) cur.name = nm;
                });
                return out;
            });
    }
    function fetchAnomalies() {
        return THS.get('/api/a-share/special-data/anomaly-analysis-list', 18000).then(function (d) {
            var out = {};
            (d && d.item || []).forEach(function (x) {
                var code = codeOf(x && x.thscode);
                if (!code) return;
                out[code] = {
                    content: String(x.analysis_content || ''),
                    keywords: (x.keyword_list || []).slice(0, 5),
                    tag: String(x.tag_name || '')
                };
            });
            return out;
        }).catch(function () { return {}; });   /* code=3002 当日暂无异动解读时静默降级 */
    }

    function load(force, onProgress) {
        if (!THS.has()) {
            state.loading = false; state.error = '';
            state.tried = true;
            return Promise.reject(new Error('情绪温度计与三池走同花顺官方数据，需要先在「我的 → 数据源」里填 Key'));
        }
        return fetchTradeCal().then(function () {
            var d = targetDate();
            var ck = LS_DATA + d;
            if (!force) {
                var c = T.readJSON(ck, null);
                if (c && c.v === '1.17.2' && (c.stat || c.up || c.brk || c.down)) {
                    state.stat = c.stat; state.up = c.up || []; state.brk = c.brk || []; state.down = c.down || [];
                    state.mon = c.mon || {}; state.anom = c.anom || {}; state.at = c.at || '';
                    state.error = ''; state.loading = false; state.tried = true;
                    var cm = {};
                    state.up.concat(state.brk, state.down).forEach(function (x) {
                        var cc = codeOf(x && (x.ticker || x.thscode));
                        if (cc && x.name) cm[cc] = String(x.name);
                    });
                    Object.keys(state.mon).forEach(function (cc) {
                        if (!state.mon[cc].name && cm[cc]) state.mon[cc].name = cm[cc];
                    });
                    state.temp = calcTemp(state.stat, { up: state.up, brk: state.brk, down: state.down }, d);
                    return;
                }
            }
            state.loading = true; state.error = ''; state.tried = true;
            if (onProgress) onProgress();
            var isCurrent = (d === recentTradeDate());
            var jobs = [
                THS.get('/api/a-share/special-data/limit-up-statistics?date=' + encodeURIComponent(d), 15000).catch(function () { return null; }),
                fetchPool('/api/a-share/special-data/limit-up-pool', d, '&sort_field=continue_day_cnt&sort_dir=desc').catch(function () { return []; }),
                fetchPool('/api/a-share/special-data/limit-break-pool', d, '&sort_field=open_times&sort_dir=desc').catch(function () { return []; }),
                fetchPool('/api/a-share/special-data/limit-down-pool', d, '&sort_field=last_limit_time&sort_dir=desc').catch(function () { return []; }),
                isCurrent ? fetchMonitors() : Promise.resolve(state.mon || {}),
                isCurrent ? fetchAnomalies() : Promise.resolve(state.anom || {})
            ];
            return Promise.all(jobs).then(function (r) {
                state.stat = r[0]; state.up = r[1] || []; state.brk = r[2] || []; state.down = r[3] || [];
                state.mon = r[4] || {}; state.anom = r[5] || {};
                /* 代码表接口不可用时，用三池名称兜底补齐监管名单 */
                var localNm = {};
                state.up.concat(state.brk, state.down).forEach(function (x) {
                    var c = codeOf(x && (x.ticker || x.thscode));
                    if (c && x.name) localNm[c] = String(x.name);
                });
                Object.keys(state.mon).forEach(function (c) {
                    if (!state.mon[c].name && localNm[c]) state.mon[c].name = localNm[c];
                });
                if (!state.stat && !state.up.length && !state.brk.length && !state.down.length) {
                    throw new Error('交易日 ' + d + ' 的官方情绪/三池接口全部返回为空，请检查 Key 权限或稍后重试');
                }
                var now = new Date();
                state.at = T.pad(now.getHours()) + ':' + T.pad(now.getMinutes());
                state.error = '';
                state.temp = calcTemp(state.stat, { up: state.up, brk: state.brk, down: state.down }, d);
                T.writeJSON(ck, {
                    v: '1.17.2', stat: state.stat, up: state.up, brk: state.brk, down: state.down,
                    mon: state.mon, anom: state.anom, at: state.at
                });
                T.writeJSON(LS_SCORE + d, { score: state.temp.score, at: state.at });
                state.loading = false;
                notifyViews();
            }, function (e) {
                state.loading = false;
                state.error = '情绪数据加载失败：' + (e && e.message ? e.message : '网络异常');
                throw e;
            });
        });
    }

    /* ---------- 情绪温度算法 ---------- */
    function calcTemp(st, pools, d) {
        var stUp = (st && st.limit_up_stock_count != null) ? Number(st.limit_up_stock_count) : 0;
        var stOpen = (st && st.open_stock_count != null) ? Number(st.open_stock_count) : 0;
        var up = stUp > 0 ? stUp : (pools.up ? pools.up.length : 0);
        var opened = stOpen > 0 ? stOpen : (pools.brk ? pools.brk.length : 0);
        var down = pools.down ? pools.down.length : 0;
        var brk = pools.brk && pools.brk.length ? pools.brk.length : opened;
        /* 统计接口当日未就绪时，用三池反推封板率，避免显示 0 / — */
        var seal = (st && st.seal_rate != null && Number(st.seal_rate) > 0) ? Number(st.seal_rate)
            : ((up + brk) > 0 ? up / (up + brk) : null);
        var maxB = 0;
        if (st && st.exact_boards && st.exact_boards.length) {
            st.exact_boards.forEach(function (x) { maxB = Math.max(maxB, Number(x.board_num) || 0); });
        }
        (pools.up || []).forEach(function (x) { maxB = Math.max(maxB, Number(x.continue_day_cnt) || 0); });

        var rates = [];
        if (st && st.page_boards) st.page_boards.forEach(function (b) {
            if (b.board_level !== 'one' && b.promotion_rate != null) rates.push(Number(b.promotion_rate));
        });
        var avgPromo = rates.length ? rates.reduce(function (a, b) { return a + b; }, 0) / rates.length : null;

        function clamp(v) { return Math.max(0, Math.min(100, v)); }
        var parts = [];
        if (seal != null) parts.push([seal * 100, 0.30]);
        if (avgPromo != null) parts.push([avgPromo * 100, 0.25]);
        parts.push([clamp(up / 80 * 100), 0.15]);
        parts.push([clamp(100 - (down + brk) / 60 * 100), 0.15]);
        parts.push([clamp(maxB / 8 * 100), 0.15]);
        var wsum = parts.reduce(function (a, p) { return a + p[1]; }, 0) || 1;
        var score = Math.round(parts.reduce(function (a, p) { return a + p[0] * p[1]; }, 0) / wsum);

        /* 与上一交易日分数对比，识别回暖 / 分歧 / 退潮 */
        var prev = null, keys = [], k;
        try { for (k = 0; k < localStorage.length; k++) { var kk = localStorage.key(k); if (kk && kk.indexOf(LS_SCORE) === 0 && kk !== LS_SCORE + d) keys.push(kk); } } catch (e) {}
        keys.sort();
        if (keys.length) {
            var pv = T.readJSON(keys[keys.length - 1], null);
            if (pv && pv.score != null) prev = Number(pv.score);
        }
        var delta = prev != null ? score - prev : null;
        var key;
        if (score < 25) key = 'ice';
        else if (score < 48) key = (delta != null && delta <= -10) ? 'ebb' : 'fix';
        else if (delta != null && delta <= -12) key = 'ebb';
        else if (delta != null && delta <= -4 && score >= 58) key = 'div';
        else if (seal != null && seal < 0.55 && up > 0 && brk > up * 0.45) key = 'div';
        else if (score >= 86 && delta != null && delta < 0) key = 'div';
        else key = 'main';
        var lv = null;
        LEVELS.forEach(function (x) { if (x.key === key) lv = x; });
        return {
            score: score, delta: delta, key: key, level: lv, seal: seal, up: up, opened: opened,
            down: down, brk: brk, maxBoard: maxB, avgPromo: avgPromo,
            secondPromo: (st && st.page_boards) ? (function () {
                var v = null; st.page_boards.forEach(function (b) { if (b.board_level === 'two') v = b.promotion_rate; });
                return v != null ? Number(v) : null;
            })() : null
        };
    }

    /* ---------- 对外供股票池 / 天梯调用 ---------- */
    function alertOf(code) {
        var m = state.mon[String(code)];
        return m || null;
    }
    function alertBadge(code) {
        var m = alertOf(code);
        if (!m) return '';
        var ttl = m.start ? (m.start + (m.end ? ' ~ ' + m.end : ' 起')) : '监控期内';
        return '<span class="pls-alert ' + (m.level === 'severe' ? 'severe' : 'watch') + '" title="' + esc(m.label + ' ' + ttl) + '">' +
            (m.level === 'severe' ? '⛔' : '⚠') + ' ' + m.label + '</span>';
    }
    function reasonOf(code) {
        var a = state.anom[String(code)];
        return a || null;
    }
    function reasonHtml(code) {
        var a = reasonOf(code);
        if (!a) return '';
        var txt = a.content || (a.keywords || []).join('、');
        if (!txt) return '';
        return '<div class="pls-reason" title="' + esc(a.tag || '异动解读') + '">' +
            (a.tag ? '<b>' + esc(a.tag) + '：</b>' : '') + esc(txt.slice(0, 90)) + '</div>';
    }
    function alertLine(code, withBadge) {
        var m = alertOf(code);
        var a = reasonOf(code);
        var txt = a ? (a.content || (a.keywords || []).join('、')) : '';
        if (!m && !txt) return '';
        return '<div class="pp-alertline">' + (withBadge !== false ? alertBadge(code) : '') +
            (m ? ' 官方监管监控中（' + esc(m.start || '') + (m.end ? ' ~ ' + esc(m.end) : ' 起') + '），注意异动核查 / 停牌风险' : '') +
            (txt ? (m ? '<br>' : '') + '异动解读：' + esc(String(txt).slice(0, 90)) : '') + '</div>';
    }

    function notifyViews() {
        try {
            var app = window.__YZ_APP__;
            if (!app) return;
            var mod = app.getModule();
            if (mod === 'pool' && window.__renderPool) {
                window.__renderPool(document.getElementById('modPool'));
            } else if (mod === 'topic') {
                var extra = document.getElementById('tpExtra');
                var on = document.querySelector('.tp-seg-btn.on');
                var mode = on && on.getAttribute('data-mode');
                if (extra && extra.style.display !== 'none' && mode === 'pulse' && window.__renderPulse) {
                    window.__renderPulse(extra, false);
                } else if (extra && extra.style.display !== 'none' && mode === 'ladder' && window.__renderLadder) {
                    window.__renderLadder(extra, false);
                }
            }
        } catch (e) {}
    }

    /* ---------- 渲染 ---------- */
    function renderTemp(root, tp) {
        var box = el('div', 'pls-temp');
        var lv = tp.level || LEVELS[0];
        var top = el('div', 'pls-temp-top');
        top.innerHTML = '<div><div class="pls-temp-lv ' + lv.cls + '">' + lv.name + '</div>' +
            '<div class="pls-pos ' + lv.bg + '" style="color:#0d0d0d">' + esc(lv.pos) + '</div></div>' +
            '<div class="pls-temp-score">情绪分 <b>' + tp.score + '</b> / 100' +
            (tp.delta != null ? '<br>较前一日 <span class="' + (tp.delta >= 0 ? 'up' : 'down') + '">' + (tp.delta >= 0 ? '+' : '') + tp.delta + '</span>' : '') + '</div>';
        box.appendChild(top);
        box.appendChild(el('div', 'pls-advice', esc(lv.tip)));
        var bar = el('div', 'pls-temp-bar');
        var marks = el('div', 'pls-temp-marks');
        LEVELS.forEach(function (x) {
            bar.appendChild(el('i', x.bg + (x.key === tp.key ? ' on' : '')));
            marks.appendChild(el('span', x.key === tp.key ? 'on' : '', x.name));
        });
        box.appendChild(bar); box.appendChild(marks);

        var kpis = el('div', 'pls-kpis');
        var cells = [
            ['涨停', tp.up, 'up'],
            ['炸板', tp.brk, 'down'],
            ['跌停', tp.down, 'down'],
            ['封板率', tp.seal != null ? Math.round(tp.seal * 100) + '%' : '—', ''],
            ['最高板', tp.maxBoard ? tp.maxBoard + '板' : '—', 'up'],
            ['2进3', tp.secondPromo != null ? Math.round(tp.secondPromo * 100) + '%' : '—', '']
        ];
        cells.forEach(function (c) {
            var d = el('div', 'pls-kpi');
            d.innerHTML = '<b class="' + c[2] + '">' + c[1] + '</b><span>' + c[0] + '</span>';
            kpis.appendChild(d);
        });
        box.appendChild(kpis);
        root.appendChild(box);
    }

    function renderProm(root, tp) {
        var sec = el('div', 'pls-sect');
        sec.appendChild(el('div', 'pls-sect-t', '晋级率与板位分布 <i>同花顺 limit-up-statistics</i>'));
        var box = el('div', 'pls-prom');
        var st = state.stat;
        BOARD_LEVELS.forEach(function (b) {
            var hit = null;
            if (st && st.page_boards) st.page_boards.forEach(function (x) { if (x.board_level === b[0]) hit = x; });
            var rate = hit && hit.promotion_rate != null ? Math.round(Number(hit.promotion_rate) * 100) : null;
            var cnt = hit && hit.stock_count != null ? hit.stock_count : '—';
            var row = el('div', 'pls-prom-row');
            row.innerHTML = '<span class="pls-prom-lv">' + b[1] + '</span>' +
                '<span class="pls-prom-bar"><i style="width:' + (rate == null ? 0 : Math.min(100, rate)) + '%"></i></span>' +
                '<span class="pls-prom-val">' + (rate == null ? '—' : rate + '%') + '</span>' +
                '<span class="pls-prom-cnt">' + cnt + ' 家</span>';
            box.appendChild(row);
        });
        sec.appendChild(box);
        if ((!st || !st.limit_up_stock_count) && state.up.length) {
            sec.appendChild(el('div', 'pls-exact', '提示：官方涨停强度统计该日尚未就绪，晋级率暂不可用；温度与涨停/炸板/跌停家数已按三池口径计算。'));
        }
        if (st && st.exact_boards && st.exact_boards.length) {
            var ex = st.exact_boards.slice().sort(function (a, b) { return (Number(b.board_num) || 0) - (Number(a.board_num) || 0); })
                .map(function (x) { return x.board_num + '板 ' + x.stock_count + '家'; }).join(' · ');
            sec.appendChild(el('div', 'pls-exact', '精确连板：' + ex));
        }
        if (st && st.trade_date) {
            sec.appendChild(el('div', 'pls-exact', '官方强度统计口径：涨停 ' + (st.limit_up_stock_count || 0) +
                ' 只 · 触及涨停 ' + (st.touched_limit_up_stock_count || 0) + ' 只 · 打开 ' + (st.open_stock_count || 0) +
                ' 只 · 封板率 ' + (st.seal_rate != null ? Math.round(Number(st.seal_rate) * 100) + '%' : '—') +
                '；下方三池明细为官方股票池口径，统计范围与强度统计略有差异。'));
        }
        sec.appendChild(el('div', 'pls-exact', '温度由封板率、晋级率、涨停家数、炸板/跌停与最高板综合计算，加昨日分数变化判断周期阶段；仅作出手环境提示，不构成投资建议。'));
        root.appendChild(sec);
    }

    function renderMonitors(root) {
        var sec = el('div', 'pls-sect');
        var arr = Object.keys(state.mon).map(function (k) { return state.mon[k]; });
        var sev = arr.filter(function (x) { return x.level === 'severe'; }).length;
        sec.appendChild(el('div', 'pls-sect-t', '监管异动监控 <i>严重异动 ' + sev + ' · 重点监控 ' + (arr.length - sev) + '</i>'));
        var box = el('div', 'pls-mon');
        if (!arr.length) box.appendChild(el('div', 'pls-mon-empty', '当前无严重异动 / 重点监控标的（异动原因与监控名单仅当日有效）'));
        else {
            var shown = state.monAll ? arr : arr.slice(0, 10);
            shown.forEach(function (m) {
                var code = null;
                Object.keys(state.mon).forEach(function (k) { if (state.mon[k] === m && !code) code = k; });
                var it = el('div', 'pls-mon-i');
                it.innerHTML = alertBadge(code) + '<b class="pls-mon-nm">' + esc(m.name || code) + '</b>' +
                    (m.name ? '<span class="pls-mon-cd">' + esc(code) + '</span>' : '') +
                    '<span class="pls-mon-dt">' + esc((m.start || '') + (m.end ? ' ~ ' + m.end : ' 起')) + '</span>';
                it.onclick = function () { if (window.__showKline) window.__showKline(code, m.name || code); };
                box.appendChild(it);
            });
            if (arr.length > 10) {
                var more = el('div', 'pls-mon-more', state.monAll ? '收起' : '展开全部 ' + arr.length + ' 只');
                more.onclick = function () { state.monAll = !state.monAll; render(root); };
                box.appendChild(more);
            }
        }
        sec.appendChild(box);
        root.appendChild(sec);
    }

    function sortedRows(tab) {
        var arr = (tab === 'up' ? state.up : (tab === 'brk' ? state.brk : state.down)).slice();
        var opts = SORTS[tab] || [];
        var idx = state.sortIdx[tab] || 0;
        var f = opts[idx] ? opts[idx][0] : 'continue_day_cnt';
        var desc = f !== 'limit_up_time' && f !== 'first_limit_time' && f !== 'first_seal_time';
        arr.sort(function (a, b) {
            var x = a[f], y = b[f];
            if (x == null) x = desc ? -1e15 : 1e15;
            if (y == null) y = desc ? -1e15 : 1e15;
            if (typeof x === 'string' || typeof y === 'string') return desc ? String(y || '').localeCompare(String(x || '')) : String(x || '').localeCompare(String(y || ''));
            return desc ? (Number(y) - Number(x)) : (Number(x) - Number(y));
        });
        return { arr: arr, sortName: opts[idx] ? opts[idx][1] : '' };
    }

    function renderPools(root) {
        var seg = el('div', 'pls-seg');
        [['up', '涨停池'], ['brk', '炸板池'], ['down', '跌停池']].forEach(function (t) {
            var n = t[0] === 'up' ? state.up.length : (t[0] === 'brk' ? state.brk.length : state.down.length);
            var b = el('div', 'pls-segb' + (state.poolTab === t[0] ? ' on' : ''), t[1] + '<em>' + n + '</em>');
            b.onclick = function () { state.poolTab = t[0]; render(root); };
            seg.appendChild(b);
        });
        root.appendChild(seg);

        var tools = el('div', 'pls-tools');
        var inp = el('input', 'pls-filter');
        inp.type = 'text'; inp.placeholder = '筛选名称 / 代码 / 涨停原因'; inp.value = state.filter;
        var sortBtn = el('div', 'pls-sort', sortedRows(state.poolTab).sortName + ' ⇄');
        sortBtn.onclick = function () {
            var opts = SORTS[state.poolTab] || [];
            state.sortIdx[state.poolTab] = ((state.sortIdx[state.poolTab] || 0) + 1) % Math.max(1, opts.length);
            render(root);
        };
        tools.appendChild(inp); tools.appendChild(sortBtn);
        root.appendChild(tools);

        var list = el('div', 'pls-list');
        root.appendChild(list);
        function paint() {
            list.innerHTML = '';
            var data = sortedRows(state.poolTab).arr;
            var f = state.filter.toLowerCase();
            var shown = 0;
            data.forEach(function (s) {
                var code = String(s.ticker || codeOf(s.thscode));
                var nm = String(s.name || code);
                var reason = String(s.limit_up_reason || '');
                if (f && nm.toLowerCase().indexOf(f) < 0 && code.indexOf(f) < 0 && reason.toLowerCase().indexOf(f) < 0) return;
                shown++;
                var row = el('div', 'pls-row');
                var pct = s.price_change_ratio_pct != null ? Number(s.price_change_ratio_pct) : null;
                var pctCls = pct > 0 ? 'up' : (pct < 0 ? 'down' : '');
                var tags = '', sub = '', rightSub = '';
                if (state.poolTab === 'up') {
                    if (s.continue_day_text) tags += '<span class="pls-tag lb">' + esc(s.continue_day_text) + '</span>';
                    if (s.is_st) tags += '<span class="pls-tag st">ST</span>';
                    if (s.is_new) tags += '<span class="pls-tag tm">新股</span>';
                    sub = '封板 ' + (s.limit_up_time || '—') + ' · 开板 ' + (s.open_times == null ? '—' : s.open_times) + ' 次' +
                        (reason ? ' · ' + esc(reason) : '');
                    rightSub = '封单 ' + fmtMoney(s.seal_money);
                } else if (state.poolTab === 'brk') {
                    sub = '首封 ' + (s.first_seal_time || '—') + ' · 末封 ' + (s.last_seal_time || '—') +
                        ' · 开板 ' + (s.open_times == null ? '—' : s.open_times) + ' 次' +
                        (s.turnover_ratio_pct != null ? ' · 换手 ' + Number(s.turnover_ratio_pct).toFixed(1) + '%' : '');
                    rightSub = fmtMoney(s.turnover);
                } else {
                    sub = '首跌 ' + (s.first_limit_time || '—') + ' · 末跌 ' + (s.last_limit_time || '—') +
                        (s.turnover_ratio_pct != null ? ' · 换手 ' + Number(s.turnover_ratio_pct).toFixed(1) + '%' : '');
                    rightSub = s.last_price != null ? Number(s.last_price).toFixed(2) : '';
                }
                row.innerHTML = '<div class="pls-main"><div class="pls-r1">' +
                    '<span class="pls-nm">' + esc(nm) + '</span><span class="pls-cd">' + code + '</span>' +
                    tags + alertBadge(code) + '</div>' +
                    '<div class="pls-r2">' + sub + '</div>' + reasonHtml(code) + '</div>' +
                    '<div class="pls-right"><div class="pls-pct ' + pctCls + '">' +
                    (pct != null ? T.fmtPct(pct) : '—') + '</div><div class="pls-sub">' + rightSub + '</div></div>';
                var add = el('span', 'pls-add', '+池');
                add.onclick = function (ev) {
                    ev.stopPropagation();
                    if (window.__YZ_POOL__ && window.__YZ_POOL__.add) {
                        var ok = window.__YZ_POOL__.add(code, nm);
                        add.textContent = ok ? '已加' : '在池';
                        add.classList.add('done');
                    }
                };
                row.appendChild(add);
                row.onclick = function () { if (window.__showKline) window.__showKline(code, nm); };
                list.appendChild(row);
            });
            if (!shown) list.innerHTML = '<div class="tp-hint" style="padding:16px;">' + (data.length ? '无匹配结果' : '该池今日无数据') + '</div>';
        }
        var timer = null;
        inp.oninput = function () { state.filter = inp.value.trim(); clearTimeout(timer); timer = setTimeout(paint, 150); };
        paint();
        root.appendChild(el('div', 'pls-note', '点股票看 K 线 · 「+池」加入股票池 · 数据：同花顺官方涨停 / 炸板 / 跌停股票池；个股异动解读仅盘中 / 盘后生成，凌晨与开盘前通常为空。'));
    }

    function render(root) {
        root.innerHTML = '';
        var wrap = el('div', 'pls-wrap');
        var head = el('div', 'pls-head');
        var showDate = (state.stat && state.stat.trade_date) ? state.stat.trade_date : targetDate();
        head.innerHTML = '<div class="pls-title">情绪温度计 <span>同花顺官方</span></div>' +
            '<div class="pls-date">数据日 ' + showDate + (state.at ? ' · ' + state.at : '') + '</div>';
        var dateBtns = el('div', 'pls-seg');
        [['', '最近交易日'], [prevTradeDate(), '上一交易日']].forEach(function (x) {
            var b = el('div', 'pls-segb' + ((state.date || '') === x[0] ? ' on' : ''), x[1]);
            b.onclick = function () {
                if ((state.date || '') === x[0] || state.loading) return;
                state.date = x[0]; state.filter = '';
                window.__renderPulse(root, true);
            };
            dateBtns.appendChild(b);
        });
        wrap.appendChild(head);
        wrap.appendChild(dateBtns);

        var msg = el('div', 'hot-msg');
        wrap.appendChild(msg);
        if (state.loading) {
            msg.innerHTML = '<span class="tp-hint">拉取同花顺情绪与三池数据…</span>';
            if (window.__YZ_PULSE_TREND__) window.__YZ_PULSE_TREND__.render(wrap);
            root.appendChild(wrap); return;
        }
        if (state.error) {
            msg.innerHTML = '<span class="tp-hint err">' + state.error + '</span>';
            var retry = el('div', 'kl-retry', '重试');
            retry.style.marginTop = '10px';
            retry.onclick = function () { window.__renderPulse(root, true); };
            msg.appendChild(retry);
            if (window.__YZ_PULSE_TREND__) window.__YZ_PULSE_TREND__.render(wrap);
            root.appendChild(wrap);
            return;
        }
        msg.style.display = 'none';
        renderTemp(wrap, state.temp || calcTemp(null, state, targetDate()));
        if (window.__YZ_PULSE_TREND__) window.__YZ_PULSE_TREND__.render(wrap);
        renderProm(wrap, state.temp);
        renderMonitors(wrap);
        renderPools(wrap);
        root.appendChild(wrap);
    }

    window.__renderPulse = function (container, force) {
        if (!container) return;
        render(container);
        if (state.loading) return;
        if (force || !state.tried) {
            state.loading = true; render(container);
            load(force, function () { render(container); }).then(function () { render(container); }, function () { render(container); });
        }
    };

    window.__YZ_PULSE__ = {
        ensureLoaded: function (force) {
            if (state.loading) return Promise.resolve();
            if (!force && state.tried) return Promise.resolve();
            return load(!!force).catch(function () {});
        },
        refresh: function () { return load(true); },
        alertOf: alertOf,
        alertBadge: alertBadge,
        alertLine: alertLine,
        reasonOf: reasonOf,
        reasonHtml: reasonHtml,
        temperature: function () { return state.temp; },
        pools: function () { return { up: state.up, brk: state.brk, down: state.down }; },
        monitorCount: function () { return Object.keys(state.mon).length; },
        anomalyCount: function () { return Object.keys(state.anom).length; },
        diag: function () {
            var td = recentTradeDate(), dms = dateMs(td);
            return Promise.all([
                THS.get('/api/a-share/special-data/limit-up-statistics?date=' + encodeURIComponent(td), 15000, 0).then(function (d) { return '涨停 ' + ((d && d.limit_up_stock_count) || 0) + ' 只 · 封板率 ' + (d && d.seal_rate != null ? Math.round(d.seal_rate * 100) + '%' : '—'); }),
                THS.get('/api/a-share/special-data/limit-up-pool?date_ms=' + dms + '&page=1&size=5', 15000, 0).then(function (d) { return ((d && d.item) || []).length + ' / ' + ((d && d.pagination && d.pagination.total) || 0) + ' 条'; }),
                THS.get('/api/a-share/special-data/limit-break-pool?date_ms=' + dms + '&page=1&size=5', 15000, 0).then(function (d) { return ((d && d.pagination && d.pagination.total) || 0) + ' 条'; }),
                THS.get('/api/a-share/special-data/limit-down-pool?date_ms=' + dms + '&page=1&size=5', 15000, 0).then(function (d) { return ((d && d.pagination && d.pagination.total) || 0) + ' 条'; }),
                THS.get('/api/a-share/special-data/abnormal-monitor-list?state=current&page=1&size=30', 15000, 0).then(function (d) { return ((d && d.item) || []).length + ' 条'; }),
                THS.get('/api/a-share/special-data/anomaly-analysis-list', 15000, 0).then(function (d) { return ((d && d.item) || []).length + ' 条'; })
            ]);
        }
    };

    /* 启动后预加载一次，方便股票池 / 天梯自动叠加重标（未配 Key 时静默跳过） */
    setTimeout(function () { if (THS.has()) window.__YZ_PULSE__.ensureLoaded(false); }, 700);
})();
