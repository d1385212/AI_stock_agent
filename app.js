/**
 * AI 台股分析 Agent v3
 * Tab: 市場總覽 | 自選股 | 個股查詢 | AI 對話
 */

// ============================================
// Configuration
// ============================================
const CONFIG = {
  CORS_PROXY: 'http://localhost:8000/api/twse?url=',
  TWSE_OPENAPI: 'https://openapi.twse.com.tw/v1',
  GEMINI_ENDPOINT: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
  RSS2JSON: 'https://api.rss2json.com/v1/api.json',
  NEWS_FEEDS: [
    // ── 財經新聞 ─────────────────────────────────────────────
    { name: 'Reuters財經', url: 'https://www.reutersagency.com/feed/?best-topics=business-finance&post_type=best', category: 'finance' },
    { name: 'CNBC', url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=100003114', category: 'finance' },
    { name: '經濟日報', url: 'https://money.udn.com/rssfeed/news/1001/5591/rss2.xml', category: 'finance' },
    // ── 突發／地緣政治新聞（關鍵！涵蓋軍事衝突、地緣政治）────────
    { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'geopolitical' },
    { name: 'Reuters突發', url: 'https://feeds.reuters.com/reuters/topNews', category: 'geopolitical' },
    { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml', category: 'geopolitical' },
    { name: 'Focus Taiwan', url: 'https://focustaiwan.tw/rss/aall.xml', category: 'geopolitical' },
  ],
  // 地緣政治風險關鍵字（偵測重大事件用）
  GEOPOLITICAL_KEYWORDS: [
    'attack', 'strike', 'missile', 'military', 'war', 'conflict', 'sanction',
    'Iran', 'Israel', 'Russia', 'Ukraine', 'China', 'Taiwan Strait', 'North Korea',
    '攻擊', '軍事', '導彈', '戰爭', '衝突', '制裁', '伊朗', '以色列', '俄羅斯', '台海',
    'explosion', 'nuclear', 'troops', 'invasion', 'airstrike', 'naval',
  ],
  HOT_STOCKS: ['2330', '2317', '2454', '2308', '3711', '2881', '2882', '2303', '2412', '2886', '3008', '2891'],
  STOCK_REFRESH_INTERVAL: 60000, // 股票行情自動刷新（每分鐘），新聞不在此列
};

// ============================================
// Utils
// ============================================
const Utils = {
  formatNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '--';
    return Number(num).toLocaleString('zh-TW');
  },
  formatDecimal(num, d = 2) {
    if (num === null || num === undefined || isNaN(num) || num === '--') return '--';
    return Number(num).toFixed(d);
  },
  formatVolume(vol) {
    if (!vol || isNaN(vol)) return '--';
    const v = Number(vol);
    if (v >= 1e8) return (v / 1e8).toFixed(2) + ' 億';
    if (v >= 1e4) return (v / 1e4).toFixed(1) + ' 萬';
    return v.toLocaleString();
  },
  formatShares(vol) {
    if (!vol || vol === '--' || isNaN(Number(vol))) return '--';
    const v = Number(vol);
    if (v >= 10000) return (v / 10000).toFixed(1) + ' 萬張';
    return Math.round(v).toLocaleString() + ' 張';
  },
  getDirection(change) {
    const c = Number(change);
    if (c > 0) return 'up';
    if (c < 0) return 'down';
    return 'flat';
  },
  getArrow(change) {
    const c = Number(change);
    if (c > 0) return '▲';
    if (c < 0) return '▼';
    return '－';
  },
  timestamp() {
    return new Date().toLocaleString('zh-TW', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
  },
  timeAgo(dateStr) {
    try {
      const diff = Date.now() - new Date(dateStr).getTime();
      const m = Math.floor(diff / 60000);
      if (m < 1) return '剛剛';
      if (m < 60) return `${m} 分鐘前`;
      const h = Math.floor(m / 60);
      if (h < 24) return `${h} 小時前`;
      return `${Math.floor(h / 24)} 天前`;
    } catch { return ''; }
  },
  isMarketOpen() {
    const now = new Date();
    const day = now.getDay();
    const t = now.getHours() * 100 + now.getMinutes();
    return day >= 1 && day <= 5 && t >= 900 && t <= 1330;
  },
};

// ============================================
// Toast
// ============================================
class Toast {
  static show(message, type = 'info', duration = 4000) {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icons = { success: '✅', error: '❌', info: 'ℹ️', warning: '⚠️' };
    toast.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span>${message}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.animation = 'toastOut 0.3s ease forwards';
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }
}

// ============================================
// API Key Manager
// ============================================
class ApiKeyManager {
  static KEY = 'gemini_api_key';
  static get() { return localStorage.getItem(this.KEY) || ''; }
  static set(key) { localStorage.setItem(this.KEY, key.trim()); }
  static has() { return !!this.get(); }
}

// ============================================
// Watchlist Manager
// ============================================
class WatchlistManager {
  static STORAGE_KEY = 'tw_watchlist_v2';

  static defaultGroups() {
    return [
      { id: 'default', name: '我的自選', stocks: [] },
      { id: 'semi', name: '半導體', stocks: ['2330', '2454', '2303'] },
      { id: 'finance', name: '金融股', stocks: ['2881', '2882', '2886'] },
      { id: 'etf', name: 'ETF', stocks: [] },
    ];
  }

  static load() {
    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        if (Array.isArray(data) && data.length > 0) return data;
      }
    } catch { }
    return this.defaultGroups();
  }

  static save(groups) {
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(groups));
  }

  static getGroups() { return this.load(); }

  static addGroup(name) {
    const groups = this.load();
    const id = 'g_' + Date.now();
    groups.push({ id, name: name.trim(), stocks: [] });
    this.save(groups);
    return id;
  }

  static deleteGroup(groupId) {
    const groups = this.load().filter(g => g.id !== groupId);
    this.save(groups);
  }

  static addStock(groupId, code) {
    const groups = this.load();
    const group = groups.find(g => g.id === groupId);
    if (!group) return false;
    if (!group.stocks.includes(code)) {
      group.stocks.push(code);
      this.save(groups);
      return true;
    }
    return false; // already in
  }

  static removeStock(groupId, code) {
    const groups = this.load();
    const group = groups.find(g => g.id === groupId);
    if (!group) return;
    group.stocks = group.stocks.filter(s => s !== code);
    this.save(groups);
  }

  static isInGroup(groupId, code) {
    const groups = this.load();
    const group = groups.find(g => g.id === groupId);
    return group ? group.stocks.includes(code) : false;
  }

  static totalCount() {
    return this.load().reduce((sum, g) => sum + g.stocks.length, 0);
  }
}

// ============================================
// Stock API — TWSE / TPEX Official
// ============================================
class StockAPI {
  static async proxyFetch(url) {
    // 加 _t 參數防止瀏覽器快取
    const sep = url.includes('?') ? '&' : '?';
    const bustUrl = url + sep + '_t=' + Date.now();
    const proxyUrl = CONFIG.CORS_PROXY + encodeURIComponent(bustUrl);
    const res = await fetch(proxyUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  static async getIndex() {
    // 優先使用即時大盤 API（盤中才會更新 z 欄位）
    try {
      const url = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_t00.tw&json=1&delay=0';
      const data = await this.proxyFetch(url);
      const item = data?.msgArray?.[0];
      if (item) {
        // 盤中：item.z 有值；盤後/假日：item.z 為 '-'，改用 item.y（昨收）
        const price = (item.z && item.z !== '-' && item.z !== '--') ? item.z : item.y;
        const prev = item.y || price;
        // MIS API：m = 成交金額（千元），換算成億元
        const volBil = item.m ? (parseFloat(item.m) / 1e5).toFixed(2) : '--';
        return { c: 'TAIEX', n: '加權指數', z: price || '--', y: prev || '--', v: volBil };
      }
    } catch (err) {
      console.warn('MIS index API failed:', err);
    }
    // Fallback：TWSE OpenAPI 歷史收盤資料
    try {
      const url = `${CONFIG.TWSE_OPENAPI}/exchangeReport/FMTQIK`;
      const data = await this.proxyFetch(url);
      if (data && data.length > 0) {
        const latest = data[data.length - 1];
        const indexVal = parseFloat(latest.TAIEX?.replace(/,/g, '') || 0);
        const change = parseFloat(latest.Change?.replace(/,/g, '') || 0);
        const tradeVal = parseFloat(latest.TradeValue?.replace(/,/g, '') || 0);
        return {
          c: 'TAIEX', n: '加權指數',
          z: indexVal.toFixed(2),
          y: (indexVal - change).toFixed(2),
          v: (tradeVal / 1e8).toFixed(2),
        };
      }
    } catch (err) {
      console.warn('TWSE FMTQIK fallback failed:', err);
    }
    return null;
  }

  static async getRealtimeByTWSE(codes) {
    if (!codes || codes.length === 0) return [];
    const tseCodes = codes.map(c => `tse_${c}.tw`).join('|');
    const otcCodes = codes.map(c => `otc_${c}.tw`).join('|');
    const exCh = `${tseCodes}|${otcCodes}`;
    const url = `https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(exCh)}&json=1&delay=0`;
    const data = await this.proxyFetch(url);
    const items = data?.msgArray || [];
    return items
      .filter(item => item.c && item.c.trim() !== '' && item.z && item.z !== '-' && item.z !== '--')
      .map(item => ({
        c: item.c, n: item.n || item.c,
        z: item.z, y: item.y || '--',
        o: item.o || '--', h: item.h || '--',
        l: item.l || '--', v: item.v || '--',
        ex: item.ex || 'tse',
      }));
  }

  static async getClosingPrices(codes) {
    try {
      const url = `${CONFIG.TWSE_OPENAPI}/exchangeReport/STOCK_DAY_ALL`;
      const data = await this.proxyFetch(url);
      if (!Array.isArray(data)) return [];
      return data.filter(item => codes.includes(item.Code)).map(item => ({
        c: item.Code, n: item.Name,
        z: item.ClosingPrice?.replace(/,/g, '') || '--',
        y: item.OpeningPrice?.replace(/,/g, '') || '--',
        o: item.OpeningPrice?.replace(/,/g, '') || '--',
        h: item.HighestPrice?.replace(/,/g, '') || '--',
        l: item.LowestPrice?.replace(/,/g, '') || '--',
        v: item.TradeVolume?.replace(/,/g, '') || '--',
      }));
    } catch { return []; }
  }

  static async getHotStocks() {
    try {
      const data = await this.getRealtimeByTWSE(CONFIG.HOT_STOCKS);
      if (data && data.length > 0) return data;
    } catch { }
    return this.getClosingPrices(CONFIG.HOT_STOCKS);
  }

  static async searchStock(code) {
    const cleanCode = code.replace(/^(tse_|otc_)/i, '').replace(/\.(TW|TWO)$/i, '').trim();
    try {
      const data = await this.getRealtimeByTWSE([cleanCode]);
      if (data && data.length > 0) return [data[0]];
    } catch { }
    const closing = await this.getClosingPrices([cleanCode]);
    if (closing.length > 0) return [closing[0]];
    return [];
  }

  static async getStocksData(codes) {
    if (!codes || codes.length === 0) return [];
    try {
      const data = await this.getRealtimeByTWSE(codes);
      if (data && data.length > 0) {
        // fill missing codes from closing if needed
        const found = new Set(data.map(d => d.c));
        const missing = codes.filter(c => !found.has(c));
        if (missing.length > 0) {
          const closing = await this.getClosingPrices(missing);
          return [...data, ...closing];
        }
        return data;
      }
    } catch { }
    return this.getClosingPrices(codes);
  }
}

// ============================================
// News Service
// ============================================
class NewsService {
  /**
   * 偵測新聞標題是否含地緣政治風險關鍵字
   */
  static isGeopolitical(title, description = '') {
    const text = (title + ' ' + description).toLowerCase();
    return CONFIG.GEOPOLITICAL_KEYWORDS.some(kw => text.includes(kw.toLowerCase()));
  }

  static async fetchNews() {
    const allNews = [];
    const fetchPromises = CONFIG.NEWS_FEEDS.map(async (feed) => {
      try {
        const url = `${CONFIG.RSS2JSON}?rss_url=${encodeURIComponent(feed.url)}&count=15`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const data = await res.json();
        if (data.items) {
          data.items.forEach(item => {
            const desc = item.description?.replace(/<[^>]*>/g, '').substring(0, 200) || '';
            const isGeo = feed.category === 'geopolitical' || this.isGeopolitical(item.title, desc);
            allNews.push({
              title: item.title,
              link: item.link,
              source: feed.name,
              pubDate: item.pubDate,
              description: desc,
              category: feed.category || 'finance',
              isGeopolitical: isGeo,
            });
          });
        }
      } catch (e) {
        console.warn(`[NewsService] Failed to fetch ${feed.name}:`, e.message || e);
      }
    });

    // 並行抓取所有 feed，加快速度
    await Promise.allSettled(fetchPromises);

    if (allNews.length === 0) return this.getFallbackNews();

    // 排序：先依地緣政治旗標，再依時間
    allNews.sort((a, b) => {
      if (a.isGeopolitical !== b.isGeopolitical) return a.isGeopolitical ? -1 : 1;
      return new Date(b.pubDate) - new Date(a.pubDate);
    });

    return allNews.slice(0, 25); // 擴大到 25 則，確保 AI 有足夠資訊
  }

  /**
   * 從 newsData 中單獨取出地緣政治重大事件，供 AI 優先分析
   */
  static extractGeopoliticalAlerts(newsData) {
    return (newsData || []).filter(n => n.isGeopolitical);
  }

  static getFallbackNews() {
    const now = new Date();
    return [
      { title: '聯準會暗示可能暫停升息，全球市場反應正面', source: 'Reuters財經', pubDate: new Date(now - 3600000).toISOString(), link: '#', description: '美聯儲最新政策聲明暗示通膨持續放緩，升息週期可能接近尾聲...', category: 'finance', isGeopolitical: false },
      { title: 'AI 晶片需求持續增長，台積電先進製程滿載', source: 'CNBC', pubDate: new Date(now - 7200000).toISOString(), link: '#', description: '生成式AI應用蓬勃發展，Nvidia、AMD訂單持續湧入...', category: 'finance', isGeopolitical: false },
      { title: '中東地緣政治緊張，油價波動影響全球市場', source: 'BBC World', pubDate: new Date(now - 10800000).toISOString(), link: '#', description: '中東局勢升溫，布蘭特原油價格波動，全球避險情緒升溫...', category: 'geopolitical', isGeopolitical: true },
      { title: '日圓持續走弱，日本央行態度成市場焦點', source: 'CNBC', pubDate: new Date(now - 14400000).toISOString(), link: '#', description: '日圓兌美元持續在低位震盪，市場關注日銀政策動向...', category: 'finance', isGeopolitical: false },
      { title: '台積電法說會重申全年目標，外資上調評等', source: '經濟日報', pubDate: new Date(now - 18000000).toISOString(), link: '#', description: '台積電在法說會維持全年美元營收成長展望，多家外資上調目標價...', category: 'finance', isGeopolitical: false },
      { title: '美股科技股領漲，那斯達克指數再創高', source: 'CNBC', pubDate: new Date(now - 21600000).toISOString(), link: '#', description: '受AI需求樂觀情緒驅動，那斯達克綜合指數本周持續走高...', category: 'finance', isGeopolitical: false },
    ];
  }
}

// ============================================
// Gemini AI Service (upgraded for chat)
// ============================================
class GeminiAI {
  static buildSystemContext(stockData, newsData) {
    const now = new Date().toLocaleString('zh-TW');
    let context = `你是一位具有豐富經驗的台股投資分析師，熟悉技術分析、基本面分析與總體經濟。現在時間是 ${now}。\n\n`;
    context += `【重要分析原則】\n`;
    context += `1. 必須客觀分析，同時提出利多與利空因素，不可單方向唱多或唱空\n`;
    context += `2. 所有建議須附上風險提醒\n`;
    context += `3. 分析要涵蓋：技術面、基本面、籌碼面、宏觀經濟、地緣政治等多個維度\n`;
    context += `4. 明確標示不確定性，避免過度自信的預測\n`;
    context += `5. ⚠️ 若新聞中出現軍事衝突、地緣政治突發事件（如：攻擊行動、導彈、制裁、戰爭），必須在分析開頭以「🚨 地緣政治警報」段落優先呈現，並評估其對台股、亞股的即時衝擊\n\n`;

    if (stockData?.index) {
      const idx = stockData.index;
      const change = (parseFloat(idx.z) - parseFloat(idx.y)).toFixed(2);
      const changePct = ((parseFloat(change) / parseFloat(idx.y)) * 100).toFixed(2);
      context += `【台股即時數據 — ${now}】\n`;
      context += `加權指數：${idx.z} 點（${change > 0 ? '+' : ''}${change}，${changePct}%），成交量：${idx.v} 億元\n\n`;
    }

    if (stockData?.hotStocks?.length > 0) {
      context += `【熱門個股表現】\n`;
      stockData.hotStocks.forEach(s => {
        const chg = (parseFloat(s.z) - parseFloat(s.y)).toFixed(2);
        const pct = ((parseFloat(chg) / parseFloat(s.y)) * 100).toFixed(2);
        context += `${s.n}(${s.c})：${s.z} 元（${chg >= 0 ? '+' : ''}${chg}，${pct}%）\n`;
      });
      context += '\n';
    }

    // ── 地緣政治警報（優先呈現）─────────────────────────────────
    const geoNews = NewsService.extractGeopoliticalAlerts(newsData);
    if (geoNews.length > 0) {
      context += `【🚨 地緣政治 & 突發事件警報（高影響力新聞，必須優先分析）】\n`;
      context += `⚠️ 以下事件可能對台股、亞股、原油、黃金產生直接衝擊，請務必在報告開頭詳細評估：\n`;
      geoNews.slice(0, 8).forEach((n, i) => {
        context += `${i + 1}. 🔴 [${n.source}] ${n.title}\n`;
        if (n.description) context += `   摘要：${n.description.substring(0, 120)}\n`;
      });
      context += '\n';
    }

    // ── 財經新聞 ──────────────────────────────────────────────
    const finNews = (newsData || []).filter(n => !n.isGeopolitical);
    if (finNews.length > 0) {
      context += `【最新國際財經新聞】\n`;
      finNews.slice(0, 10).forEach((n, i) => {
        context += `${i + 1}. [${n.source}] ${n.title}\n`;
        if (n.description) context += `   ${n.description.substring(0, 100)}\n`;
      });
      context += '\n';
    }

    context += `【影響台股的關鍵宏觀因素（請在分析中一一評估）】\n`;
    context += `- 美國：Fed利率政策、美股走勢（S&P500、納斯達克）、美元指數\n`;
    context += `- 亞洲：日圓匯率與日本央行政策、韓元走勢、南韓半導體競爭\n`;
    context += `- 中國：中美貿易關係、中國經濟數據、紅色供應鏈壓力\n`;
    context += `- 台灣本地：外資買賣超、融資餘額、主力動向、台幣匯率\n`;
    context += `- 產業鏈：AI晶片需求、HBM記憶體、CoWoS先進封裝、電動車\n`;
    context += `- 地緣政治：台海情勢、美中科技戰、出口管制、中東衝突（油價）\n`;
    context += `- 商品：原油價格（地緣政治敏感）、銅價、黃金（避險需求）、DRAM現貨報價\n\n`;

    return context;
  }

  static async chat(messages, stockData, newsData) {
    const apiKey = ApiKeyManager.get();
    if (!apiKey) throw new Error('請先設定 Gemini API Key');

    const systemContext = this.buildSystemContext(stockData, newsData);
    const systemMsg = { role: 'user', parts: [{ text: systemContext + '\n以下是對話內容，請根據上述背景資訊回答問題：' }] };
    const systemAck = { role: 'model', parts: [{ text: '明白，我已了解當前市場背景資訊，將客觀、多角度地分析您的問題。' }] };

    const contents = [systemMsg, systemAck, ...messages.map(m => ({
      role: m.role === 'user' ? 'user' : 'model',
      parts: [{ text: m.content }],
    }))];

    const url = `${CONFIG.GEMINI_ENDPOINT}?key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents,
        generationConfig: { temperature: 0.75, maxOutputTokens: 16384 },
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(`Gemini API 錯誤：${errData?.error?.message || `HTTP ${res.status}`}`);
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Gemini 回應為空');
    return text;
  }

  // One-shot analysis for market overview tab
  static async analyzeMarket(stockData, newsData) {
    const systemContext = this.buildSystemContext(stockData, newsData);
    const geoAlerts = NewsService.extractGeopoliticalAlerts(newsData);
    const hasGeoAlert = geoAlerts.length > 0;

    const prompt = systemContext + `
請根據以上資訊，提供一份完整的台股走勢分析報告，內容必須包含：
${hasGeoAlert ? `
0. 🚨 **地緣政治突發警報**（⚠️ 本次分析最高優先事項）
   - 逐一說明上方「地緣政治警報」中每則事件的發展背景
   - 評估對台股、亞股、全球市場的即時衝擊（利多/利空？影響程度？）
   - 受影響的關鍵產業（軍工、能源、航運、科技等）
   - 投資人應如何因應此類突發事件
` : ''}
1. 📊 **大盤走勢評估**
   - 當前大盤表現分析（漲跌原因，是否受地緣政治衝擊？）
   - 量能意義解讀

2. 🔥 **重點個股分析**（選 3-5 檔）
   - 各股走勢分析
   - 產業類股表現

3. 🌍 **國際情勢影響**（必須涵蓋：Fed、美股、日圓、中美關係、地緣政治衝突）
   - 特別說明任何軍事衝突、制裁、地緣政治緊張對亞洲市場的傳導機制
   - 避險資產（黃金、美元、日圓）的動向分析

4. 📈 **短期走勢預測**（1-5 個交易日）
   - 樂觀情境（需要哪些條件）
   - 悲觀情境（含地緣政治風險升溫的可能影響）
   - 支撐位與壓力位

5. 💡 **操作建議**
   - 積極型投資人建議
   - 穩健型投資人建議
   - 保守型投資人建議
   - 主要風險事項（含地緣政治黑天鵝風險）

⚠️ 請在報告末尾附上免責聲明，說明此分析僅供參考，不構成投資建議，投資人應自行評估風險。

請以繁體中文回答，語氣專業，分析深入且客觀。`;

    return this.chat([{ role: 'user', content: prompt }], null, null);
  }

  // One-shot analysis for specific stock
  static async analyzeStock(stockInfo, stockData, newsData) {
    const systemContext = this.buildSystemContext(stockData, newsData);
    const stockDesc = stockInfo
      ? `${stockInfo.n}（代號：${stockInfo.c}）現價：${stockInfo.z} 元，昨收：${stockInfo.y} 元，開盤：${stockInfo.o}，最高：${stockInfo.h}，最低：${stockInfo.l}，成交量：${stockInfo.v} 張`
      : '（股票資訊載入中）';

    const prompt = systemContext + `
請針對以下個股進行深度分析：
${stockDesc}

請包含：
1. 📊 **技術面分析**
   - 當日走勢解讀（高低點、量價關係）
   - 支撐位與壓力位（盡量給出具體數字）

2. 🏢 **公司基本面**
   - 該公司在台股的地位與主要業務
   - 近期重要消息（配合新聞背景）

3. 🌍 **外部環境因素**
   - 哪些宏觀因素對此股影響最大？
   - 產業鏈上下游狀況

4. 📈 **多空情境分析**
   - 上漲情境與觸發條件
   - 下跌情境與風險因素

5. 💡 **操作參考**
   - 短線、中線操作思路各為何？
   - 值得注意的關鍵觀察點

⚠️ 請在分析末尾加上免責聲明。
請以繁體中文回答，語氣專業但易懂。`;

    return this.chat([{ role: 'user', content: prompt }], null, null);
  }

  static formatResponse(text) {
    return text
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/^### (.+)$/gm, '<h5>$1</h5>')
      .replace(/^## (.+)$/gm, '<h5>$1</h5>')
      .replace(/^# (.+)$/gm, '<h5>$1</h5>')
      .replace(/^[-*] (.+)$/gm, '• $1')
      .replace(/\n/g, '<br>');
  }
}

// ============================================
// Tab Controller
// ============================================
class TabController {
  constructor() {
    this.currentTab = 'overview';
    this.tabs = ['overview', 'watchlist', 'search', 'chat'];
  }

  init() {
    this.tabs.forEach(tab => {
      const btn = document.getElementById(`tab-btn-${tab}`);
      if (btn) btn.addEventListener('click', () => this.switchTo(tab));
    });
  }

  switchTo(tab) {
    if (this.currentTab === tab) return;
    // Deactivate current
    document.getElementById(`tab-btn-${this.currentTab}`)?.classList.remove('active');
    document.getElementById(`pane-${this.currentTab}`)?.classList.add('hidden');
    // Activate new
    this.currentTab = tab;
    document.getElementById(`tab-btn-${tab}`)?.classList.add('active');
    document.getElementById(`pane-${tab}`)?.classList.remove('hidden');
  }

  goTo(tab) { this.switchTo(tab); }
}

// ============================================
// Dashboard (Tab 1: 市場總覽)
// ============================================
class Dashboard {
  constructor() {
    this.stockData = { index: null, hotStocks: [] };
    this.newsData = [];
  }

  renderIndex(data) {
    if (!data) return;
    const currentPrice = parseFloat(data.z);
    const prevClose = parseFloat(data.y);
    const change = currentPrice - prevClose;
    const changePct = (change / prevClose * 100);
    const dir = Utils.getDirection(change);

    document.getElementById('indexValue').textContent = Utils.formatNumber(currentPrice);
    document.getElementById('indexValue').className = `stat-value ${dir}`;
    document.getElementById('indexChange').textContent = `${Utils.getArrow(change)} ${Math.abs(change).toFixed(2)}（${change >= 0 ? '+' : ''}${changePct.toFixed(2)}%）`;
    document.getElementById('indexChange').className = `stat-change ${dir}`;
    document.getElementById('indexCard').className = `stat-card ${dir === 'flat' ? 'neutral' : dir}`;
  }

  renderVolume(data) {
    if (!data) return;
    const vol = parseFloat(data.v);
    const el = document.getElementById('volumeValue');
    el.textContent = isNaN(vol) ? data.v : Utils.formatNumber(vol);
    const desc = document.getElementById('volumeDesc');
    if (vol > 4000) { desc.textContent = '🔥 爆量交易'; desc.className = 'stat-change up'; }
    else if (vol > 2500) { desc.textContent = '📊 量能正常'; desc.className = 'stat-change'; }
    else { desc.textContent = '📉 量縮觀望'; desc.className = 'stat-change down'; }
  }

  renderUpDown(hotStocks) {
    let up = 0, down = 0, flat = 0;
    hotStocks.forEach(s => {
      const c = parseFloat(s.z) - parseFloat(s.y);
      if (c > 0) up++; else if (c < 0) down++; else flat++;
    });
    document.getElementById('upDownValue').textContent = `${up} / ${down}`;
    document.getElementById('upDownDesc').textContent = `上漲 ${up} / 下跌 ${down} / 平盤 ${flat}`;
    const card = document.getElementById('upDownCard');
    const desc = document.getElementById('upDownDesc');
    if (up > down) { card.className = 'stat-card up'; desc.className = 'stat-change up'; }
    else if (down > up) { card.className = 'stat-card down'; desc.className = 'stat-change down'; }
    else { card.className = 'stat-card neutral'; desc.className = 'stat-change'; }
  }

  renderTime() {
    document.getElementById('timeValue').textContent = Utils.timestamp();
  }

  renderHotStocks(stocks) {
    const tbody = document.getElementById('hotStocksBody');
    if (!stocks || stocks.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5"><div class="empty-state"><div class="empty-state-icon">📈</div><div class="empty-state-text">暫無數據</div></div></td></tr>';
      return;
    }
    const sorted = [...stocks].sort((a, b) => {
      const ca = Math.abs((parseFloat(a.z) - parseFloat(a.y)) / parseFloat(a.y));
      const cb = Math.abs((parseFloat(b.z) - parseFloat(b.y)) / parseFloat(b.y));
      return cb - ca;
    });
    tbody.innerHTML = sorted.map(s => {
      const price = parseFloat(s.z);
      const prev = parseFloat(s.y);
      const change = price - prev;
      const pct = (change / prev * 100);
      const dir = Utils.getDirection(change);
      const arrow = Utils.getArrow(change);
      return `
        <tr class="stock-row" data-code="${s.c}" style="cursor:pointer;">
          <td><div class="stock-name">${s.n}</div><div class="stock-code">${s.c}</div></td>
          <td class="stock-price" style="color:var(--stock-${dir === 'flat' ? 'flat' : dir})">${Utils.formatDecimal(price)}</td>
          <td><div class="stock-change-cell ${dir}">${arrow} ${Math.abs(change).toFixed(2)} (${change >= 0 ? '+' : ''}${pct.toFixed(2)}%)</div></td>
          <td class="stock-volume">${Utils.formatShares(s.v)}</td>
          <td><button class="btn btn-ghost btn-sm wl-quick-add" data-code="${s.c}" data-name="${s.n}" title="加入自選股">⭐</button></td>
        </tr>`;
    }).join('');

    // Row click → stock detail
    tbody.querySelectorAll('.stock-row').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.wl-quick-add')) return;
        window.app.goToStockDetail(row.dataset.code);
      });
    });
    tbody.querySelectorAll('.wl-quick-add').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.app.showWatchlistModal(btn.dataset.code, btn.dataset.name, btn.dataset.price);
      });
    });
  }

  renderNews(news) {
    const container = document.getElementById('newsList');
    if (!news || news.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📰</div><div class="empty-state-text">暫無新聞</div></div>';
      return;
    }
    const tags = (item) => {
      const title = item.title || '';
      const result = [];
      // 地緣政治標籤（優先）
      if (item.isGeopolitical) result.push({ label: '⚡地緣政治', cls: 'news-tag geo' });
      // 財經關鍵字標籤
      const map = {
        '半導體': ['半導體', '晶片', 'TSMC', '台積電', 'semiconductor'],
        'AI': ['AI', '人工智慧', 'ChatGPT', 'artificial intelligence'],
        '央行/利率': ['央行', 'Fed', '聯準會', '利率', 'interest rate'],
        '中國': ['中國', 'China', '北京', 'Beijing'],
        '原油': ['原油', 'oil', '石油', 'crude'],
        '電動車': ['電動車', 'EV', 'Tesla'],
        '軍事': ['attack', 'strike', 'missile', 'military', '攻擊', '導彈', '軍事', 'airstrike'],
        '制裁': ['sanction', '制裁'],
      };
      Object.entries(map).forEach(([tag, kws]) => {
        if (kws.some(kw => title.toLowerCase().includes(kw.toLowerCase()))) {
          result.push({ label: tag, cls: 'news-tag' });
        }
      });
      return result.slice(0, 3);
    };
    container.innerHTML = news.map(item => {
      const itemTags = tags(item);
      const isAlert = item.isGeopolitical;
      return `
      <a class="news-item${isAlert ? ' news-item-alert' : ''}" href="${item.link}" target="_blank" rel="noopener">
        <div class="news-source">${isAlert ? '🔴 ' : ''}${item.source}</div>
        <div class="news-title">${item.title}</div>
        <div class="news-meta">
          <span>${Utils.timeAgo(item.pubDate)}</span>
          ${itemTags.map(t => `<span class="${t.cls}">${t.label}</span>`).join('')}
        </div>
      </a>`;
    }).join('');
  }

  updateMarketStatus() {
    const dot = document.getElementById('statusDot');
    const text = document.getElementById('statusText');
    if (Utils.isMarketOpen()) { dot.classList.remove('offline'); text.textContent = '開盤中'; }
    else {
      dot.classList.add('offline');
      const day = new Date().getDay();
      if (day === 0 || day === 6) text.textContent = '假日休市';
      else text.textContent = new Date().getHours() < 9 ? '盤前準備' : '已收盤';
    }
  }
}

// ============================================
// Watchlist View (Tab 2: 自選股)
// ============================================
class WatchlistView {
  constructor() {
    this.currentGroupId = null;
  }

  init() {
    const groups = WatchlistManager.getGroups();
    this.currentGroupId = groups[0]?.id || null;
    this.renderGroupTabs();
    this.renderTable();
    this.bindEvents();
  }

  bindEvents() {
    document.getElementById('addGroupBtn').addEventListener('click', () => {
      document.getElementById('addGroupForm').classList.remove('hidden');
      document.getElementById('newGroupNameInput').focus();
    });
    document.getElementById('cancelAddGroupBtn').addEventListener('click', () => {
      document.getElementById('addGroupForm').classList.add('hidden');
    });
    document.getElementById('confirmAddGroupBtn').addEventListener('click', () => this.addGroup());
    document.getElementById('newGroupNameInput').addEventListener('keydown', e => { if (e.key === 'Enter') this.addGroup(); });

    document.getElementById('wlAddStockBtn').addEventListener('click', () => {
      document.getElementById('wlAddStockForm').classList.remove('hidden');
      document.getElementById('wlStockSearchInput').focus();
    });
    document.getElementById('wlCancelAddStockBtn').addEventListener('click', () => {
      document.getElementById('wlAddStockForm').classList.add('hidden');
    });
    document.getElementById('wlStockSearchBtn').addEventListener('click', () => this.addStock());
    document.getElementById('wlStockSearchInput').addEventListener('keydown', e => { if (e.key === 'Enter') this.addStock(); });

    document.getElementById('wlRefreshBtn').addEventListener('click', () => this.renderTable());
    document.getElementById('wlDeleteGroupBtn').addEventListener('click', () => this.deleteCurrentGroup());
  }

  addGroup() {
    const input = document.getElementById('newGroupNameInput');
    const name = input.value.trim();
    if (!name) { Toast.show('請輸入群組名稱', 'warning'); return; }
    const id = WatchlistManager.addGroup(name);
    this.currentGroupId = id;
    input.value = '';
    document.getElementById('addGroupForm').classList.add('hidden');
    this.renderGroupTabs();
    this.renderTable();
    this.updateBadge();
    Toast.show(`群組「${name}」已建立`, 'success');
  }

  deleteCurrentGroup() {
    const groups = WatchlistManager.getGroups();
    const group = groups.find(g => g.id === this.currentGroupId);
    if (!group) return;
    if (!confirm(`確定刪除群組「${group.name}」嗎？此群組內的股票紀錄也會一併刪除。`)) return;
    WatchlistManager.deleteGroup(this.currentGroupId);
    const remaining = WatchlistManager.getGroups();
    this.currentGroupId = remaining[0]?.id || null;
    this.renderGroupTabs();
    this.renderTable();
    this.updateBadge();
    Toast.show(`群組已刪除`, 'info');
  }

  renderGroupTabs() {
    const groups = WatchlistManager.getGroups();
    const scroll = document.getElementById('wlGroupScroll');
    scroll.innerHTML = groups.map(g => `
      <button class="wl-group-tab ${g.id === this.currentGroupId ? 'active' : ''}" data-gid="${g.id}">
        ${g.name} <span class="wl-tab-count">${g.stocks.length}</span>
      </button>`).join('');
    scroll.querySelectorAll('.wl-group-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        this.currentGroupId = btn.dataset.gid;
        this.renderGroupTabs();
        this.renderTable();
      });
    });

    // Show/hide delete button (don't allow deleting default)
    const isDefault = this.currentGroupId === 'default';
    document.getElementById('wlDeleteGroupBtn').classList.toggle('hidden', isDefault);
  }

  async renderTable() {
    const groups = WatchlistManager.getGroups();
    const group = groups.find(g => g.id === this.currentGroupId);
    if (!group) {
      document.getElementById('wlTableBody').innerHTML = '<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">⭐</div><div class="empty-state-text">請先建立或選擇群組</div></div></td></tr>';
      return;
    }
    document.getElementById('wlGroupName').textContent = group.name;
    if (group.stocks.length === 0) {
      document.getElementById('wlTableBody').innerHTML = '<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">⭐</div><div class="empty-state-text">此群組尚無自選股<br>點擊「＋ 新增個股」搜尋加入</div></div></td></tr>';
      return;
    }
    document.getElementById('wlTableBody').innerHTML = '<tr><td colspan="6" style="text-align:center;padding:1.5rem;color:var(--text-tertiary);font-size:0.85rem;">載入中...</td></tr>';
    try {
      const stocks = await StockAPI.getStocksData(group.stocks);
      // Preserve order of group.stocks
      const stockMap = new Map(stocks.map(s => [s.c, s]));
      const ordered = group.stocks.map(code => stockMap.get(code) || { c: code, n: code, z: '--', y: '--', v: '--' });
      this.renderStockRows(ordered, group.id);
    } catch (err) {
      document.getElementById('wlTableBody').innerHTML = '<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">⚠️</div><div class="empty-state-text">載入失敗，請稍後重試</div></div></td></tr>';
    }
  }

  renderStockRows(stocks, groupId) {
    const tbody = document.getElementById('wlTableBody');
    tbody.innerHTML = stocks.map(s => {
      const price = parseFloat(s.z);
      const prev = parseFloat(s.y);
      const change = price - prev;
      const pct = (change / prev * 100);
      const dir = isNaN(change) ? 'flat' : Utils.getDirection(change);
      const arrow = isNaN(change) ? '－' : Utils.getArrow(change);
      return `
        <tr class="stock-row" data-code="${s.c}" style="cursor:pointer;">
          <td><div class="stock-name">${s.n}</div><div class="stock-code">${s.c}</div></td>
          <td class="stock-price" style="color:var(--stock-${dir === 'flat' ? 'flat' : dir})">${isNaN(price) ? '--' : Utils.formatDecimal(price)}</td>
          <td><span style="color:var(--stock-${dir === 'flat' ? 'flat' : dir});font-family:var(--font-mono);font-weight:600;">${isNaN(change) ? '--' : (arrow + ' ' + Math.abs(change).toFixed(2))}</span></td>
          <td><span style="color:var(--stock-${dir === 'flat' ? 'flat' : dir});font-family:var(--font-mono);font-weight:600;">${isNaN(pct) ? '--' : (pct >= 0 ? '+' : '') + pct.toFixed(2) + '%'}</span></td>
          <td class="stock-volume">${Utils.formatShares(s.v)}</td>
          <td><button class="wl-remove-btn" data-code="${s.c}" data-gid="${groupId}" title="移除">🗑</button></td>
        </tr>`;
    }).join('');

    tbody.querySelectorAll('.stock-row').forEach(row => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.wl-remove-btn')) return;
        window.app.goToStockDetail(row.dataset.code);
      });
    });
    tbody.querySelectorAll('.wl-remove-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        WatchlistManager.removeStock(btn.dataset.gid, btn.dataset.code);
        this.renderGroupTabs();
        this.renderTable();
        this.updateBadge();
        Toast.show(`已從「${document.getElementById('wlGroupName').textContent}」移除`, 'info');
      });
    });
  }

  async addStock() {
    const input = document.getElementById('wlStockSearchInput');
    const code = input.value.trim();
    if (!code) { Toast.show('請輸入股票代號', 'warning'); return; }
    Toast.show(`查詢中...`, 'info', 2000);
    try {
      const stocks = await StockAPI.searchStock(code);
      if (!stocks || stocks.length === 0) { Toast.show(`找不到代號 ${code}`, 'error'); return; }
      const s = stocks[0];
      const added = WatchlistManager.addStock(this.currentGroupId, s.c);
      input.value = '';
      document.getElementById('wlAddStockForm').classList.add('hidden');
      this.renderGroupTabs();
      await this.renderTable();
      this.updateBadge();
      Toast.show(added ? `已加入 ${s.n}（${s.c}）` : `${s.n} 已在群組中`, added ? 'success' : 'info');
    } catch (err) {
      Toast.show(`查詢失敗：${err.message}`, 'error');
    }
  }

  updateBadge() {
    const total = WatchlistManager.totalCount();
    const badge = document.getElementById('watchlistBadge');
    badge.textContent = total;
    badge.classList.toggle('hidden', total === 0);
  }
}

// ============================================
// Stock Search View (Tab 3: 個股查詢)
// ============================================
class StockSearchView {
  constructor() {
    this.currentStock = null;
  }

  init() {
    document.getElementById('searchBtn').addEventListener('click', () => this.doSearch());
    document.getElementById('stockSearchInput').addEventListener('keydown', e => { if (e.key === 'Enter') this.doSearch(); });

    // Quick chips
    document.querySelectorAll('.chip').forEach(chip => {
      chip.addEventListener('click', () => {
        document.getElementById('stockSearchInput').value = chip.dataset.code;
        this.doSearch();
      });
    });

    document.getElementById('sdAddToWatchlistBtn').addEventListener('click', () => {
      if (!this.currentStock) return;
      window.app.showWatchlistModal(this.currentStock.c, this.currentStock.n, this.currentStock.z);
    });

    document.getElementById('sdAskAiBtn').addEventListener('click', () => {
      if (!this.currentStock) return;
      window.app.askAiAboutStock(this.currentStock);
    });
  }

  async doSearch(code) {
    const searchInput = document.getElementById('stockSearchInput');
    const rawCode = code || searchInput.value.trim();
    if (!rawCode) { Toast.show('請輸入股票代號', 'warning'); return; }
    searchInput.value = rawCode;
    Toast.show(`查詢 ${rawCode} 中...`, 'info', 2000);
    try {
      const stocks = await StockAPI.searchStock(rawCode);
      if (!stocks || stocks.length === 0) { Toast.show(`找不到代號 ${rawCode}`, 'error'); return; }
      this.renderDetail(stocks[0]);
    } catch (err) {
      Toast.show(`查詢失敗：${err.message}`, 'error');
    }
  }

  renderDetail(stock) {
    this.currentStock = stock;
    const price = parseFloat(stock.z);
    const prev = parseFloat(stock.y);
    const change = price - prev;
    const pct = (change / prev * 100);
    const dir = isNaN(change) ? 'flat' : Utils.getDirection(change);
    const arrow = Utils.getArrow(change);

    document.getElementById('sdName').textContent = stock.n;
    document.getElementById('sdCode').textContent = `${stock.c}　${stock.ex === 'otc' ? '上櫃' : '上市'}`;

    const priceEl = document.getElementById('sdPrice');
    priceEl.textContent = isNaN(price) ? '--' : Utils.formatDecimal(price);
    priceEl.style.color = `var(--stock-${dir === 'flat' ? 'flat' : dir})`;

    const changeEl = document.getElementById('sdChange');
    changeEl.textContent = isNaN(change) ? '--' : `${arrow} ${Math.abs(change).toFixed(2)}（${change >= 0 ? '+' : ''}${pct.toFixed(2)}%）`;
    changeEl.style.color = `var(--stock-${dir === 'flat' ? 'flat' : dir})`;

    document.getElementById('sdOpen').textContent = Utils.formatDecimal(stock.o);
    document.getElementById('sdHigh').textContent = Utils.formatDecimal(stock.h);
    document.getElementById('sdLow').textContent = Utils.formatDecimal(stock.l);
    document.getElementById('sdPrev').textContent = Utils.formatDecimal(stock.y);
    document.getElementById('sdVol').textContent = Utils.formatShares(stock.v);
    const pctEl = document.getElementById('sdChgPct');
    pctEl.textContent = isNaN(pct) ? '--' : `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
    pctEl.style.color = `var(--stock-${dir === 'flat' ? 'flat' : dir})`;

    document.getElementById('stockDetailPage').classList.remove('hidden');
    document.getElementById('sdAiReport').classList.add('hidden');
    document.getElementById('sdAiReport').classList.remove('visible');
  }

  async showAiAnalysis(stock, stockData, newsData) {
    const reportDiv = document.getElementById('sdAiReport');
    const content = document.getElementById('sdReportContent');
    reportDiv.classList.remove('hidden');
    reportDiv.classList.add('visible');
    content.innerHTML = `<div class="ai-loading"><div class="ai-loading-dots"><span></span><span></span><span></span></div><div class="ai-loading-text">Gemini AI 正在分析 ${stock.n}...</div></div>`;
    try {
      const result = await GeminiAI.analyzeStock(stock, stockData, newsData);
      content.innerHTML = GeminiAI.formatResponse(result);
      document.getElementById('sdReportTime').textContent = `生成時間：${Utils.timestamp()}`;
    } catch (err) {
      content.innerHTML = `<div class="empty-state"><div class="empty-state-icon">❌</div><div class="empty-state-text">分析失敗：${err.message}</div></div>`;
    }
  }
}

// ============================================
// Conversation API — 後端 SQLite 封裝
// ============================================
class ConversationAPI {
  static BASE = 'http://localhost:8000/api/conversations';

  static async list() {
    const r = await fetch(this.BASE); return r.json();
  }
  static async create(title = '新對話') {
    const r = await fetch(this.BASE, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    }); return r.json();
  }
  static async getMessages(id) {
    const r = await fetch(`${this.BASE}/${id}/messages`); return r.json();
  }
  static async addMessage(id, role, content) {
    const r = await fetch(`${this.BASE}/${id}/messages`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role, content })
    }); return r.json();
  }
  static async rename(id, title) {
    const r = await fetch(`${this.BASE}/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title })
    }); return r.json();
  }
  static async del(id) {
    const r = await fetch(`${this.BASE}/${id}`, { method: 'DELETE' }); return r.json();
  }
  static async importLegacy(messages) {
    const r = await fetch(`${this.BASE}/import`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages })
    }); return r.json();
  }
}

// ============================================
// Conversation Sidebar
// ============================================
class ConversationSidebar {
  constructor(chatController) {
    this.chat = chatController;
    this.conversations = [];
  }

  async init() {
    document.getElementById('newConvBtn').addEventListener('click', () => this.newConversation());
    await this.refresh();
    await this._migrateLegacy();
  }

  async _migrateLegacy() {
    const KEY = 'ai_chat_history_v1';
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const msgs = JSON.parse(raw);
      if (!Array.isArray(msgs) || msgs.length === 0) { localStorage.removeItem(KEY); return; }
      await ConversationAPI.importLegacy(msgs);
      localStorage.removeItem(KEY);
      await this.refresh();
      Toast.show('已將舊版對話紀錄匯入資料庫 ✅', 'success', 4000);
    } catch (e) { console.warn('Legacy migration failed:', e); }
  }

  async refresh() {
    try { this.conversations = await ConversationAPI.list(); }
    catch { this.conversations = []; }
    this.render();
  }

  render() {
    const list = document.getElementById('convList');
    if (this.conversations.length === 0) {
      list.innerHTML = '<div class="conv-empty">尚無對話紀錄<br>點擊「＋ 新增對話」開始</div>';
      return;
    }
    list.innerHTML = this.conversations.map(c => {
      const isActive = c.id === this.chat.currentConvId;
      const date = c.updated_at ? c.updated_at.slice(0, 10) : '';
      return `
        <div class="conv-item ${isActive ? 'active' : ''}" data-id="${c.id}">
          <div class="conv-item-body" data-id="${c.id}">
            <div class="conv-title">${this._esc(c.title)}</div>
            <div class="conv-date">${date}</div>
          </div>
          <div class="conv-item-actions">
            <button class="conv-btn conv-rename-btn" data-id="${c.id}" title="重新命名">✏️</button>
            <button class="conv-btn conv-delete-btn" data-id="${c.id}" title="刪除對話">🗑</button>
          </div>
        </div>`;
    }).join('');

    list.querySelectorAll('.conv-item-body').forEach(el =>
      el.addEventListener('click', () => this.chat.loadConversation(Number(el.dataset.id)))
    );
    list.querySelectorAll('.conv-rename-btn').forEach(btn =>
      btn.addEventListener('click', e => { e.stopPropagation(); this.renamePrompt(Number(btn.dataset.id)); })
    );
    list.querySelectorAll('.conv-delete-btn').forEach(btn =>
      btn.addEventListener('click', e => { e.stopPropagation(); this.deleteConv(Number(btn.dataset.id)); })
    );
  }

  async newConversation() {
    try {
      const conv = await ConversationAPI.create('新對話');
      this.chat.currentConvId = conv.id;
      this.chat.messages = [];
      this.chat.renderMessages();
      await this.refresh();
    } catch { Toast.show('建立對話失敗，請確認伺服器已啟動', 'error'); }
  }

  async renamePrompt(id) {
    const conv = this.conversations.find(c => c.id === id);
    const newTitle = prompt('請輸入新標題：', conv?.title || '');
    if (!newTitle || !newTitle.trim()) return;
    try { await ConversationAPI.rename(id, newTitle.trim()); await this.refresh(); }
    catch { Toast.show('改名失敗', 'error'); }
  }

  async deleteConv(id) {
    const conv = this.conversations.find(c => c.id === id);
    if (!confirm(`確定刪除「${conv?.title}」嗎？此操作無法復原。`)) return;
    try {
      await ConversationAPI.del(id);
      if (this.chat.currentConvId === id) {
        this.chat.currentConvId = null;
        this.chat.messages = [];
        this.chat.renderMessages();
      }
      await this.refresh();
      Toast.show('對話已刪除', 'info');
    } catch { Toast.show('刪除失敗', 'error'); }
  }

  _esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
}

// ============================================
// AI Chat Controller (Tab 4: AI 對話)
// ============================================
class AIChatController {
  constructor() {
    this.messages = [];
    this.currentConvId = null;
    this.isLoading = false;
    this.sidebar = new ConversationSidebar(this);
  }

  async init() {
    document.getElementById('chatSendBtn').addEventListener('click', () => this.send());
    const textarea = document.getElementById('chatInput');
    textarea.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.send(); }
    });
    textarea.addEventListener('input', () => {
      textarea.style.height = 'auto';
      textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
    });
    document.querySelectorAll('.qp-btn').forEach(btn =>
      btn.addEventListener('click', () => {
        document.getElementById('chatInput').value = btn.dataset.prompt;
        this.send();
      })
    );

    await this.sidebar.init();
    // 自動載入最新對話
    if (this.sidebar.conversations.length > 0) {
      await this.loadConversation(this.sidebar.conversations[0].id);
    }
  }

  async loadConversation(id) {
    this.currentConvId = id;
    try {
      const msgs = await ConversationAPI.getMessages(id);
      this.messages = msgs.map(m => ({ role: m.role, content: m.content }));
    } catch { this.messages = []; }
    this.renderMessages();
    this.sidebar.render();
    setTimeout(() => {
      const c = document.getElementById('chatMessages');
      if (c) c.scrollTop = c.scrollHeight;
    }, 50);
  }

  async send(overrideText) {
    if (this.isLoading) return;
    if (!ApiKeyManager.has()) {
      Toast.show('請先設定 Gemini API Key', 'warning');
      window.app.showSetup();
      return;
    }
    const textarea = document.getElementById('chatInput');
    const text = (overrideText || textarea.value).trim();
    if (!text) return;

    // 沒有當前對話時自動建立
    if (!this.currentConvId) {
      try {
        const conv = await ConversationAPI.create('新對話');
        this.currentConvId = conv.id;
        await this.sidebar.refresh();
      } catch {
        Toast.show('無法建立對話，請確認伺服器已啟動', 'error');
        return;
      }
    }

    textarea.value = '';
    textarea.style.height = 'auto';
    this.messages.push({ role: 'user', content: text });
    this.renderMessages();
    this.showThinking();
    this.isLoading = true;
    this.setInputEnabled(false);

    try { await ConversationAPI.addMessage(this.currentConvId, 'user', text); } catch { }
    await this.sidebar.refresh(); // 更新標題（後端自動命名）

    try {
      const reply = await GeminiAI.chat(this.messages, window.app.dashboard.stockData, window.app.dashboard.newsData);
      this.removeThinking();
      this.messages.push({ role: 'assistant', content: reply });
      this.renderMessages();
      try { await ConversationAPI.addMessage(this.currentConvId, 'assistant', reply); } catch { }
    } catch (err) {
      this.removeThinking();
      this.messages.push({ role: 'assistant', content: `❌ 發生錯誤：${err.message}` });
      this.renderMessages();
    } finally {
      this.isLoading = false;
      this.setInputEnabled(true);
    }
  }

  renderMessages() {
    const container = document.getElementById('chatMessages');
    container.innerHTML = '';
    if (this.messages.length === 0) {
      container.innerHTML = `<div class="chat-welcome">
        <div class="chat-welcome-avatar">🤖</div>
        <div class="chat-welcome-text">
          <h3>你好！我是你的 AI 台股助理</h3>
          <p>我會結合台股即時行情、國際宏觀經濟、地緣政治等因素，<strong>客觀</strong>分析市場多空情境與操作策略。</p>
          <p style="color:var(--warning);font-size:0.82rem;margin-top:0.5rem;">⚠️ 所有分析僅供參考，不構成投資建議，請謹慎評估風險。</p>
        </div></div>`;
      return;
    }
    this.messages.forEach(msg => {
      const div = document.createElement('div');
      div.className = `chat-msg ${msg.role === 'user' ? 'user' : 'ai'}`;
      div.innerHTML = `
        <div class="chat-msg-avatar">${msg.role === 'user' ? '👤' : '🤖'}</div>
        <div class="chat-msg-bubble">${msg.role === 'assistant' ? GeminiAI.formatResponse(msg.content) : this.escapeHtml(msg.content)}</div>`;
      container.appendChild(div);
    });
    container.scrollTop = container.scrollHeight;
  }

  showThinking() {
    const container = document.getElementById('chatMessages');
    const div = document.createElement('div');
    div.className = 'chat-msg ai'; div.id = 'thinkingMsg';
    div.innerHTML = `
      <div class="chat-msg-avatar">🤖</div>
      <div class="chat-thinking">
        <div class="chat-thinking-dots"><span></span><span></span><span></span></div>
        <span class="chat-thinking-text">AI 分析中...</span>
      </div>`;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  }

  removeThinking() { document.getElementById('thinkingMsg')?.remove(); }
  setInputEnabled(enabled) {
    document.getElementById('chatInput').disabled = !enabled;
    document.getElementById('chatSendBtn').disabled = !enabled;
  }
  escapeHtml(text) { return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  sendPrompt(text) { document.getElementById('chatInput').value = text; this.send(); }
}


// ============================================
// Watchlist Modal (for "Add to watchlist")
// ============================================
class WatchlistModal {
  constructor() {
    this.targetCode = null;
    this.targetName = null;
  }

  init() {
    document.getElementById('closeWatchlistModal').addEventListener('click', () => this.close());
    document.getElementById('watchlistModal').addEventListener('click', (e) => {
      if (e.target === document.getElementById('watchlistModal')) this.close();
    });
    document.getElementById('createGroupAndAddBtn').addEventListener('click', () => this.createGroupAndAdd());
    document.getElementById('newGroupInput').addEventListener('keydown', e => { if (e.key === 'Enter') this.createGroupAndAdd(); });
  }

  open(code, name, price) {
    this.targetCode = code;
    this.targetName = name;
    document.getElementById('modalStockInfo').innerHTML = `<strong>${name}</strong>（${code}）${price ? ' — 現價：' + price + ' 元' : ''}`;
    this.renderGroupList();
    document.getElementById('watchlistModal').classList.remove('hidden');
    document.getElementById('newGroupInput').value = '';
  }

  close() {
    document.getElementById('watchlistModal').classList.add('hidden');
  }

  renderGroupList() {
    const groups = WatchlistManager.getGroups();
    const list = document.getElementById('modalGroupList');
    list.innerHTML = groups.map(g => {
      const inGroup = WatchlistManager.isInGroup(g.id, this.targetCode);
      return `
        <div class="modal-group-item ${inGroup ? 'already-in' : ''}" data-gid="${g.id}">
          <span>${g.name} <small class="wl-tab-count">(${g.stocks.length})</small></span>
          ${inGroup ? '<span class="already-tag">✅ 已在此群組</span>' : '<span style="color:var(--accent-primary);font-size:0.82rem;">＋ 加入</span>'}
        </div>`;
    }).join('');

    list.querySelectorAll('.modal-group-item:not(.already-in)').forEach(item => {
      item.addEventListener('click', () => {
        const gid = item.dataset.gid;
        const group = groups.find(g => g.id === gid);
        WatchlistManager.addStock(gid, this.targetCode);
        window.app.watchlistView.renderGroupTabs();
        window.app.watchlistView.updateBadge();
        Toast.show(`已加入「${group?.name}」！`, 'success');
        this.close();
      });
    });
  }

  createGroupAndAdd() {
    const input = document.getElementById('newGroupInput');
    const name = input.value.trim();
    if (!name) { Toast.show('請輸入群組名稱', 'warning'); return; }
    const id = WatchlistManager.addGroup(name);
    WatchlistManager.addStock(id, this.targetCode);
    window.app.watchlistView.renderGroupTabs();
    window.app.watchlistView.updateBadge();
    Toast.show(`已建立群組「${name}」並加入 ${this.targetName}`, 'success');
    this.close();
  }
}

// ============================================
// App Controller
// ============================================
class App {
  constructor() {
    this.tabController = new TabController();
    this.dashboard = new Dashboard();
    this.watchlistView = new WatchlistView();
    this.stockSearchView = new StockSearchView();
    this.chatController = new AIChatController();
    this.watchlistModal = new WatchlistModal();
    this.isAnalyzing = false;
    this.refreshInterval = null;
    this.init();
  }

  async init() {
    this.tabController.init();
    this.watchlistView.init();
    this.stockSearchView.init();
    this.chatController.init();
    this.watchlistModal.init();
    this.bindCommonEvents();

    this.dashboard.updateMarketStatus();
    this.watchlistView.updateBadge();

    // API key check
    if (!ApiKeyManager.has()) document.getElementById('setupOverlay').classList.remove('hidden');
    else document.getElementById('setupOverlay').classList.add('hidden');

    // 啟動時只自動載入股票行情，新聞需手動點擊「重新整理新聞」
    await this.refreshStocks();
    this.dashboard.renderTime();
    this.dashboard.updateMarketStatus();
    this.startAutoRefresh();
    // 提示使用者手動抓取新聞
    this._showNewsPrompt();
  }

  bindCommonEvents() {
    document.getElementById('saveApiKeyBtn').addEventListener('click', () => this.saveApiKey());
    document.getElementById('skipSetupBtn').addEventListener('click', () => this.skipSetup());
    document.getElementById('settingsBtn').addEventListener('click', () => this.showSetup());
    document.getElementById('apiKeyInput').addEventListener('keydown', e => { if (e.key === 'Enter') this.saveApiKey(); });

    document.getElementById('refreshStocksBtn').addEventListener('click', () => this.refreshStocks());
    // 新聞按鈕：純手動，不會被定時器觸發
    document.getElementById('refreshNewsBtn').addEventListener('click', () => this.refreshNews());
    document.getElementById('analyzeBtn').addEventListener('click', () => this.runMarketAnalysis());
  }

  // 啟動時在新聞區顯示「請手動點擊抓取」提示
  _showNewsPrompt() {
    const list = document.getElementById('newsList');
    if (list) {
      list.innerHTML = `
        <div class="empty-state" style="padding:2.5rem 1rem;">
          <div class="empty-state-icon">📰</div>
          <div class="empty-state-text">
            新聞尚未載入<br>
            <span style="font-size:0.82rem;color:var(--text-tertiary);margin-top:0.4rem;display:block;">
              點擊右上角「🔄 重新整理新聞」按鈕，<br>從 7 個新聞來源手動抓取最新資訊
            </span>
          </div>
        </div>`;
    }
  }

  saveApiKey() {
    const key = document.getElementById('apiKeyInput').value.trim();
    if (!key) { Toast.show('請輸入 API Key', 'warning'); return; }
    ApiKeyManager.set(key);
    document.getElementById('setupOverlay').classList.add('hidden');
    Toast.show('API Key 已儲存！AI 分析功能已啟用 🚀', 'success');
  }

  skipSetup() {
    document.getElementById('setupOverlay').classList.add('hidden');
    Toast.show('你可以稍後點擊 ⚙️ 設定 API Key', 'info');
  }

  showSetup() {
    document.getElementById('setupOverlay').classList.remove('hidden');
    document.getElementById('apiKeyInput').value = ApiKeyManager.get();
  }

  // 只刷新股票行情（供自動定時器使用）
  async refreshAll() {
    await this.refreshStocks();
    this.dashboard.renderTime();
    this.dashboard.updateMarketStatus();
  }

  async refreshStocks() {
    try {
      const [idx, hotStocks] = await Promise.all([StockAPI.getIndex(), StockAPI.getHotStocks()]);
      this.dashboard.stockData.index = idx;
      this.dashboard.stockData.hotStocks = hotStocks;
      this.dashboard.renderIndex(idx);
      this.dashboard.renderVolume(idx);
      this.dashboard.renderUpDown(hotStocks);
      this.dashboard.renderHotStocks(hotStocks);
      this.dashboard.renderTime();
    } catch (err) {
      console.error('refreshStocks failed:', err);
    }
  }

  // ⚠️ 新聞為純手動觸發，不會被自動定時器呼叫
  // 60 秒冷卻期，防止連點造成 rss2json API 額度爆掉
  async refreshNews() {
    const btn = document.getElementById('refreshNewsBtn');
    const lastFetchKey = '_newsLastFetch';
    const cooldown = 60000; // 60 秒冷卻

    const last = parseInt(sessionStorage.getItem(lastFetchKey) || '0', 10);
    const elapsed = Date.now() - last;
    if (elapsed < cooldown) {
      const remain = Math.ceil((cooldown - elapsed) / 1000);
      Toast.show(`新聞剛剛已抓取，請等待 ${remain} 秒後再試`, 'warning', 3000);
      return;
    }

    // Loading 狀態
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '⏳ 抓取中...';
    }
    document.getElementById('newsList').innerHTML =
      '<div class="empty-state"><div class="ai-loading-dots"><span></span><span></span><span></span></div><div class="empty-state-text" style="margin-top:0.75rem;">正在從 7 個新聞來源抓取資料...</div></div>';

    try {
      const news = await NewsService.fetchNews();
      this.dashboard.newsData = news;
      this.dashboard.renderNews(news);
      sessionStorage.setItem(lastFetchKey, String(Date.now()));
      // 更新 chatContextText 顯示新聞已刷新
      document.getElementById('chatContextText').textContent =
        `AI 已載入台股即時數據與國際新聞（新聞更新：${Utils.timestamp()}）`;
      // 更新按鈕上的最後更新時間
      this._updateNewsBtnLabel();
      Toast.show(`新聞已更新，共 ${news.length} 則（含地緣政治警報）`, 'success');
    } catch (err) {
      document.getElementById('newsList').innerHTML =
        '<div class="empty-state"><div class="empty-state-icon">❌</div><div class="empty-state-text">抓取失敗，請稍後再試</div></div>';
      Toast.show('新聞抓取失敗：' + err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '🔄 重新整理新聞';
      }
    }
  }

  _updateNewsBtnLabel() {
    const btn = document.getElementById('refreshNewsBtn');
    if (!btn) return;
    const now = new Date();
    const hm = now.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
    btn.title = `上次更新：${hm}（每次點擊消耗 7 次 API 額度）`;
  }

  async runMarketAnalysis() {
    if (this.isAnalyzing) return;
    if (!ApiKeyManager.has()) { Toast.show('請先設定 Gemini API Key', 'warning'); this.showSetup(); return; }
    this.isAnalyzing = true;
    const btn = document.getElementById('analyzeBtn');
    const report = document.getElementById('aiReport');
    const content = document.getElementById('reportContent');
    btn.disabled = true;
    btn.innerHTML = '⏳ AI 分析中...';
    report.classList.add('visible');
    content.innerHTML = `<div class="ai-loading"><div class="ai-loading-dots"><span></span><span></span><span></span></div><div class="ai-loading-text">Gemini AI 正在全面分析台股數據與國際時事...</div></div>`;
    try {
      const result = await GeminiAI.analyzeMarket(this.dashboard.stockData, this.dashboard.newsData);
      content.innerHTML = GeminiAI.formatResponse(result);
      document.getElementById('reportTime').textContent = `生成時間：${Utils.timestamp()}`;
      Toast.show('AI 分析報告已生成！', 'success');
    } catch (err) {
      content.innerHTML = `<div class="empty-state"><div class="empty-state-icon">❌</div><div class="empty-state-text">分析失敗：${err.message}</div></div>`;
      Toast.show(`AI 分析失敗：${err.message}`, 'error');
    } finally {
      this.isAnalyzing = false;
      btn.disabled = false;
      btn.innerHTML = '✨ 開始 AI 分析';
    }
  }

  // Navigate to stock detail tab with a specific code
  goToStockDetail(code) {
    this.tabController.goTo('search');
    this.stockSearchView.doSearch(code);
  }

  // Open watchlist modal for adding a stock
  showWatchlistModal(code, name, price) {
    this.watchlistModal.open(code, name, price);
  }

  // Go to AI chat tab and ask about a specific stock
  askAiAboutStock(stock) {
    this.tabController.goTo('chat');
    const prompt = `請幫我深度分析 ${stock.n}（代號：${stock.c}）。目前股價：${stock.z} 元，昨收：${stock.y} 元。請客觀分析其技術面走勢、基本面優劣、市場環境影響，以及目前的多空情境與操作思路。`;
    setTimeout(() => this.chatController.sendPrompt(prompt), 100);
  }

  // 只有股票行情自動定時刷新，新聞完全不在此範圍內
  startAutoRefresh() {
    if (this.refreshInterval) clearInterval(this.refreshInterval);
    this.refreshInterval = setInterval(() => this.refreshAll(), CONFIG.STOCK_REFRESH_INTERVAL);
  }
}

// ============================================
// Initialize
// ============================================
document.addEventListener('DOMContentLoaded', () => {
  window.app = new App();
});
