/* ============================================================
   游资动向 · 人气榜
   主源：同花顺官方热榜（日榜 / 小时榜 / 飙升榜，各最多100名）
         行情用官方快照批量补齐
   兜底：未配Key或官方失败时回退东财人气榜（emappdata，深度约100）
   行点击 → K线浮层；「+池」→ 加入股票池观察层
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;
    var THS = window.__YZ_THS__;

    var API_RANK = 'https://emappdata.eastmoney.com/stockrank/getAllCurrentList';
    var API_ULIST = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
    var LS_HOT = 'yz_hot_';
    var LS_HOT_THS = 'yz_hotths_';
    var LS_MODE = 'yz_hot_mode';

    var state = {
        ranks: [], quotes: {}, loading: false, error: '', updatedAt: '', filter: '', progress: '',
        src: 'ths', mode: T.readJSON(LS_MODE, 'day') || 'day', note: ''
    };

    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }

    /* ---------- 官方热榜 ---------- */
    function thsList(mode) {
        var path = (mode === 'sky')
            ? '/api/a-share/special-data/skyrocket-list?period=day&limit=100'
            : '/api/a-share/special-data/hot-stock-list?period=' + (mode === 'hour' ? 'hour' : 'day') + '&limit=100';
        return THS.get(path, 15000).then(function (d) {
            return (d.item || []).map(function (x) {
                return { code: String(x.ticker), name: x.name, rk: x.rank, rc: x.rank_change, hisRc: x.rank_change, heat: x.heat, trend: x.rank_trend };
            });
        });
    }

    /* ---------- 东财兜底 ---------- */
    function postJSON(url, body, ms, retry) {
        ms = ms || 12000; if (retry == null) retry = 2;
        var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
        var timer = setTimeout(function () { if (ctl) try { ctl.abort(); } catch (e) {} }, ms);
        return fetch(url, {
            method: 'POST', credentials: 'omit', cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined
        }).then(function (r) { clearTimeout(timer); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
            .catch(function (e) {
                clearTimeout(timer);
                if (retry > 0) return new Promise(function (r) { setTimeout(r, 700 * (retry + 1)); }).then(function () { return postJSON(url, body, ms, retry - 1); });
                throw e;
            });
    }
    function scToSecid(sc) {
        var code = String(sc).replace(/^[A-Za-z]+/, '');
        var m = /^SH/i.test(sc) ? 1 : 0;
        return { secid: m + '.' + code, code: code };
    }
    function emAllRanks(onProgress) {
        var all = [];
        function page(pn) {
            return postJSON(API_RANK, {
                appId: 'appId01', globalId: '786e4c21-70dc-435a-93bb-38',
                marketType: '', pageNo: pn, pageSize: 50
            }).then(function (j) {
                var d = (j && j.data) || [];
                d.forEach(function (x) { all.push({ code: scToSecid(x.sc).code, name: '', rk: x.rk, rc: x.rc, hisRc: x.hisRc }); });
                if (onProgress) onProgress(all.length);
                if (d.length >= 50 && pn < 20) return page(pn + 1);
                return all;
            });
        }
        return page(1);
    }
    function emQuotes(ranks) {
        var secids = ranks.map(function (r) { return (/^(60|68|9)/.test(r.code) ? '1.' : '0.') + r.code; });
        var quotes = {}, chunks = [];
        for (var i = 0; i < secids.length; i += 60) chunks.push(secids.slice(i, i + 60));
        return T.eachLimit(chunks, 3, function (chunk) {
            var url = API_ULIST + '?secids=' + chunk.join(',') + '&fields=f12,f14,f2,f3,f8&fltt=2&invt=2';
            return T.fetchJSON(url, 10000).then(function (j) {
                var d = j && j.data && j.data.diff;
                if (!d) return;
                var arr = Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; });
                arr.forEach(function (x) { if (x && x.f12) quotes[x.f12] = { name: x.f14, price: x.f2, pct: x.f3 }; });
            }).catch(function () {});
        }).then(function () { return quotes; });
    }
    function latestCache(prefix) {
        var best = null;
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(prefix) === 0) {
                    var d = k.slice(prefix.length);
                    var v = T.readJSON(k, null);
                    if (v && v.ranks && v.ranks.length && (!best || d > best.date)) best = { date: d, ranks: v.ranks, quotes: v.quotes, at: v.at };
                }
            }
        } catch (e) {}
        return best;
    }

    /* ---------- 加载 ---------- */
    function load(force, onProgress) {
        state.loading = true; state.error = ''; state.note = '';
        var useThs = THS && THS.has();
        var cacheKey = useThs ? (LS_HOT_THS + T.todayKey() + '_' + state.mode) : (LS_HOT + T.todayKey());
        if (!force) {
            var c = T.readJSON(cacheKey, null);
            if (c && c.ranks && c.ranks.length) {
                state.ranks = c.ranks; state.quotes = c.quotes || {}; state.updatedAt = c.at || '';
                state.src = useThs ? 'ths' : 'em'; state.loading = false;
                return Promise.resolve();
            }
        }
        if (useThs) {
            state.progress = '拉取同花顺官方热榜…'; if (onProgress) onProgress();
            return thsList(state.mode).then(function (ranks) {
                if (!ranks.length) throw new Error('官方热榜返回为空');
                state.ranks = ranks; state.src = 'ths';
                state.progress = '补齐行情中…'; if (onProgress) onProgress();
                return THS.snapshots(ranks.map(function (r) { return r.code; }));
            }).then(function (q) {
                state.quotes = q;
                state.updatedAt = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
                state.loading = false; state.progress = '';
                T.writeJSON(cacheKey, { ranks: state.ranks, quotes: state.quotes, at: state.updatedAt });
            }).catch(function (e) {
                /* 官方失败 → 先试当日/历史缓存，再退东财 */
                var fb = latestCache(LS_HOT_THS);
                if (fb) {
                    state.ranks = fb.ranks; state.quotes = fb.quotes || {}; state.src = 'ths';
                    state.updatedAt = (fb.at || '') + '（' + fb.date + ' 缓存）';
                    state.note = '官方接口暂不可用，显示最近缓存';
                    state.loading = false; state.progress = '';
                    return;
                }
                state.note = '官方热榜失败（' + (e && e.message ? e.message : '网络异常') + '），已回退东财';
                return loadEm(force, onProgress);
            });
        }
        return loadEm(force, onProgress);
    }

    function loadEm(force, onProgress) {
        state.src = 'em';
        state.progress = '东财人气榜加载中…'; if (onProgress) onProgress();
        return emAllRanks(function (n) { state.progress = '已加载 ' + n + ' 名…'; if (onProgress) onProgress(); })
            .then(function (ranks) {
                if (!ranks.length) throw new Error('人气榜返回为空');
                state.ranks = ranks;
                return emQuotes(ranks);
            })
            .then(function (q) {
                state.quotes = q;
                state.updatedAt = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
                state.loading = false; state.progress = '';
                T.writeJSON(LS_HOT + T.todayKey(), { ranks: state.ranks, quotes: state.quotes, at: state.updatedAt });
            })
            .catch(function (e) {
                var fb = latestCache(LS_HOT);
                state.loading = false; state.progress = '';
                if (fb) {
                    state.ranks = fb.ranks; state.quotes = fb.quotes || {};
                    state.updatedAt = (fb.at || '') + '（' + fb.date + ' 缓存）';
                    state.error = '';
                    return;
                }
                state.error = '人气榜加载失败：' + (e && e.message ? e.message : '网络异常');
                throw e;
            });
    }

    function rankOf(code) {
        code = String(code);
        for (var i = 0; i < state.ranks.length; i++) if (String(state.ranks[i].code) === code) return state.ranks[i];
        return null;
    }

    /* ---------- 渲染 ---------- */
    function modeName() { return state.mode === 'hour' ? '小时榜' : (state.mode === 'sky' ? '飙升榜' : '日榜'); }

    function render(root) {
        root.innerHTML = '';
        var head = el('div', 'hot-head');
        var srcTxt = state.src === 'ths' ? '同花顺官方热榜' : '东财人气榜（兜底）';
        head.innerHTML = '<div class="hot-title">' + srcTxt + ' <span class="hot-count">' + state.ranks.length + ' 名</span></div>' +
            '<div class="hot-sub">' + (state.updatedAt ? state.updatedAt + ' 更新 · ' : '') + modeName() + ' · 点股票看K线 · 「+池」加入观察</div>';
        root.appendChild(head);

        if (THS && THS.has()) {
            var seg = el('div', 'rot-src');
            [['day', '日榜'], ['hour', '小时榜'], ['sky', '飙升榜']].forEach(function (m) {
                var b = el('div', 'rot-src-btn' + (state.mode === m[0] ? ' on' : ''), m[1]);
                b.onclick = function () {
                    if (state.mode === m[0] || state.loading) return;
                    state.mode = m[0]; T.writeJSON(LS_MODE, m[0]);
                    state.ranks = []; state.quotes = {};
                    window.__renderHot(root, true);
                };
                seg.appendChild(b);
            });
            root.appendChild(seg);
        }
        if (state.note) root.appendChild(el('div', 'rot-src-note', state.note));

        var filter = el('input', 'hot-filter');
        filter.type = 'text'; filter.placeholder = '筛选名称 / 代码'; filter.value = state.filter;
        filter.oninput = function () { state.filter = filter.value.trim(); renderList(list); };
        root.appendChild(filter);

        var msg = el('div', 'hot-msg');
        root.appendChild(msg);
        var list = el('div', 'hot-list');
        root.appendChild(list);

        if (state.loading) { msg.innerHTML = '<span class="tp-hint">' + (state.progress || '加载中…') + '</span>'; return; }
        if (state.error) { msg.innerHTML = '<span class="tp-hint err">' + state.error + '（点右上刷新重试）</span>'; return; }
        msg.style.display = 'none';
        renderList(list);
    }

    function renderList(list) {
        list.innerHTML = '';
        var f = state.filter.toLowerCase(), shown = 0;
        state.ranks.forEach(function (r) {
            var q = state.quotes[r.code] || {};
            var name = r.name || q.name || r.code;
            if (f && name.toLowerCase().indexOf(f) < 0 && r.code.indexOf(f) < 0) return;
            shown++;
            var row = el('div', 'hot-row');
            var pct = Number(q.pct);
            var pctCls = pct > 0 ? 'up' : (pct < 0 ? 'down' : '');
            var rc = Number(r.rc) || 0;
            var rcTxt = rc === 0 ? '持平' : (rc > 0 ? '↑' + rc : '↓' + Math.abs(rc));
            var rcCls = rc > 0 ? 'up' : (rc < 0 ? 'down' : 'hot-flat');
            row.innerHTML =
                '<span class="hot-rk' + (r.rk <= 3 ? ' hot-top' : '') + '">' + r.rk + '</span>' +
                '<span class="hot-nm"><b>' + name + '</b><i>' + r.code + '</i></span>' +
                '<span class="hot-px ' + pctCls + '">' + (q.price != null && q.price !== '-' ? Number(q.price).toFixed(2) : '—') + '</span>' +
                '<span class="hot-pct ' + pctCls + '">' + (q.pct != null && q.pct !== '-' ? T.fmtPct(pct) : '—') + '</span>' +
                '<span class="hot-his ' + rcCls + '" title="排名变化">' + rcTxt + '</span>';
            var add = el('span', 'hot-add', '+池');
            add.onclick = function (e) {
                e.stopPropagation();
                if (window.__YZ_POOL__ && window.__YZ_POOL__.add) {
                    var ok = window.__YZ_POOL__.add(r.code, name);
                    add.textContent = ok ? '已加' : '在池';
                    add.classList.add('done');
                }
            };
            row.appendChild(add);
            row.onclick = function () { if (window.__showKline) window.__showKline(r.code, name); };
            list.appendChild(row);
        });
        if (!shown) list.innerHTML = '<div class="tp-hint" style="padding:16px;">无匹配结果</div>';
    }

    window.__renderHot = function (container, force) {
        if (!container) return;
        render(container);
        if (state.loading) return;
        if (force || !state.ranks.length) {
            state.loading = true; render(container);
            load(force, function () { render(container); }).then(function () { render(container); }, function () { render(container); });
        }
    };

    /* 供股票池「人气」项复用 */
    window.__YZ_HOT__ = {
        ensureLoaded: function () {
            if (state.ranks.length) return Promise.resolve(state.ranks);
            return load(false, null).then(function () { return state.ranks; }, function () { return state.ranks; });
        },
        rankOf: rankOf,
        total: function () { return state.ranks.length; }
    };
})();
