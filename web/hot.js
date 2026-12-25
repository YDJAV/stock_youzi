/* ============================================================
   游资动向 · 东财人气榜（全量加载）
   数据源：emappdata.eastmoney.com/stockrank/getAllCurrentList
   接口实际深度约 100 名（pageSize=50 逐页拉，拉到空页为止）
   名称/现价/涨幅用 push2 ulist.np 批量补齐
   行点击 → K线浮层；「+池」→ 手动加入股票池观察层
   ============================================================ */
(function () {
    'use strict';
    var T = window.__YZ_TOPIC__;
    if (!T) return;

    var API_RANK = 'https://emappdata.eastmoney.com/stockrank/getAllCurrentList';
    var API_ULIST = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
    var LS_HOT = 'yz_hot_';

    var state = { ranks: [], quotes: {}, loading: false, error: '', updatedAt: '', filter: '', progress: '' };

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

    /* 最近一日可用缓存（今日接口被限流/断网时回退，标注缓存日期） */
    function latestHotCache() {
        var best = null;
        try {
            for (var i = 0; i < localStorage.length; i++) {
                var k = localStorage.key(i);
                if (k && k.indexOf(LS_HOT) === 0) {
                    var d = k.slice(LS_HOT.length);
                    var v = T.readJSON(k, null);
                    if (v && v.ranks && v.ranks.length && (!best || d > best.date)) best = { date: d, ranks: v.ranks, quotes: v.quotes, at: v.at };
                }
            }
        } catch (e) {}
        return best;
    }

    function scToSecid(sc) {
        var code = String(sc).replace(/^[A-Za-z]+/, '');
        var m = /^SH/i.test(sc) ? 1 : 0;
        return { secid: m + '.' + code, code: code };
    }

    /* 逐页拉全量排名 */
    function fetchAllRanks(onProgress) {
        var all = [];
        function page(pn) {
            return postJSON(API_RANK, {
                appId: 'appId01', globalId: '786e4c21-70dc-435a-93bb-38',
                marketType: '', pageNo: pn, pageSize: 50
            }).then(function (j) {
                var d = (j && j.data) || [];
                d.forEach(function (x) { all.push({ sc: x.sc, rk: x.rk, rc: x.rc, hisRc: x.hisRc }); });
                if (onProgress) onProgress(all.length);
                if (d.length >= 50 && pn < 20) return page(pn + 1);
                return all;
            });
        }
        return page(1);
    }

    function fetchQuotes(ranks) {
        var secids = ranks.map(function (r) { return scToSecid(r.sc).secid; });
        var quotes = {};
        var chunks = [];
        for (var i = 0; i < secids.length; i += 60) chunks.push(secids.slice(i, i + 60));
        return T.eachLimit(chunks, 3, function (chunk) {
            var url = API_ULIST + '?secids=' + chunk.join(',') + '&fields=f12,f14,f2,f3,f8&fltt=2&invt=2';
            return T.fetchJSON(url, 10000).then(function (j) {
                var d = j && j.data && j.data.diff;
                if (!d) return;
                var arr = Array.isArray(d) ? d : Object.keys(d).map(function (k) { return d[k]; });
                arr.forEach(function (x) {
                    if (x && x.f12) quotes[x.f12] = { name: x.f14, price: x.f2, pct: x.f3, turn: x.f8 };
                });
            }).catch(function () {});
        }).then(function () { return quotes; });
    }

    function load(force, onProgress) {
        var key = LS_HOT + T.todayKey();
        if (!force) {
            var cached = T.readJSON(key, null);
            if (cached && cached.ranks && cached.ranks.length) {
                state.ranks = cached.ranks; state.quotes = cached.quotes || {};
                state.updatedAt = cached.at || '';
                return Promise.resolve();
            }
        }
        state.loading = true; state.error = '';
        return fetchAllRanks(function (n) { state.progress = '已加载 ' + n + ' 名…'; if (onProgress) onProgress(); })
            .then(function (ranks) {
                if (!ranks.length) throw new Error('人气榜返回为空');
                state.ranks = ranks;
                state.progress = '补齐行情中…'; if (onProgress) onProgress();
                return fetchQuotes(ranks);
            })
            .then(function (quotes) {
                state.quotes = quotes;
                state.updatedAt = T.pad(new Date().getHours()) + ':' + T.pad(new Date().getMinutes());
                state.loading = false; state.progress = '';
                T.writeJSON(key, { ranks: state.ranks, quotes: state.quotes, at: state.updatedAt });
            })
            .catch(function (e) {
                state.loading = false; state.progress = '';
                /* 今日接口失败（限流/断网）时回退最近一日缓存，避免整页空白 */
                var fb = latestHotCache();
                if (fb) {
                    state.ranks = fb.ranks; state.quotes = fb.quotes || {};
                    state.updatedAt = (fb.at || '') + '（' + fb.date + ' 缓存）';
                    state.error = '';
                    return;
                }
                state.error = '人气榜加载失败：' + (e && e.message ? e.message : '网络异常') + '（可能瞬时限流，点右上刷新重试）';
                throw e;
            });
    }

    function rankOf(code) {
        code = String(code);
        for (var i = 0; i < state.ranks.length; i++) {
            if (scToSecid(state.ranks[i].sc).code === code) return state.ranks[i];
        }
        return null;
    }

    /* ---------- 渲染 ---------- */
    function el(tag, cls, html) { var d = document.createElement(tag); if (cls) d.className = cls; if (html != null) d.innerHTML = html; return d; }

    function render(root) {
        root.innerHTML = '';
        var head = el('div', 'hot-head');
        head.innerHTML = '<div class="hot-title">东财人气榜 <span class="hot-count">' + state.ranks.length + ' 名</span></div>' +
            '<div class="hot-sub">' + (state.updatedAt ? state.updatedAt + ' 更新 · ' : '') + '点股票看K线 · 「+池」加入观察</div>';
        root.appendChild(head);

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
        var f = state.filter.toLowerCase();
        var shown = 0;
        state.ranks.forEach(function (r) {
            var info = scToSecid(r.sc);
            var q = state.quotes[info.code] || {};
            var name = q.name || info.code;
            if (f && name.toLowerCase().indexOf(f) < 0 && info.code.indexOf(f) < 0) return;
            shown++;
            var row = el('div', 'hot-row');
            var pct = Number(q.pct);
            var pctCls = pct > 0 ? 'up' : (pct < 0 ? 'down' : '');
            var his = Number(r.hisRc) || 0;
            var hisTxt = his === 0 ? '持平' : (his > 0 ? '+' + his : '' + his);
            var hisCls = his > 0 ? 'up' : (his < 0 ? 'down' : 'hot-flat');
            row.innerHTML =
                '<span class="hot-rk' + (r.rk <= 3 ? ' hot-top' : '') + '">' + r.rk + '</span>' +
                '<span class="hot-nm"><b>' + name + '</b><i>' + info.code + '</i></span>' +
                '<span class="hot-px ' + pctCls + '">' + (q.price != null && q.price !== '-' ? Number(q.price).toFixed(2) : '—') + '</span>' +
                '<span class="hot-pct ' + pctCls + '">' + (q.pct != null && q.pct !== '-' ? T.fmtPct(pct) : '—') + '</span>' +
                '<span class="hot-his ' + hisCls + '" title="较昨日排名变化">' + hisTxt + '</span>';
            var add = el('span', 'hot-add', '+池');
            add.onclick = function (e) {
                e.stopPropagation();
                if (window.__YZ_POOL__ && window.__YZ_POOL__.add) {
                    var ok = window.__YZ_POOL__.add(info.code, name);
                    add.textContent = ok ? '已加' : '在池';
                    add.classList.add('done');
                }
            };
            row.appendChild(add);
            row.onclick = function () { if (window.__showKline) window.__showKline(info.code, name); };
            list.appendChild(row);
        });
        if (!shown) list.innerHTML = '<div class="tp-hint" style="padding:16px;">无匹配结果</div>';
    }

    window.__renderHot = function (container, force) {
        if (!container) return;
        render(container);
        if (state.loading) return;
        var needLoad = force || !state.ranks.length;
        if (needLoad) {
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