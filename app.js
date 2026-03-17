const QUERY_FILTER = `* and ClientRequestPath: "/api/metrics/blank"
not ClientIP: "45.33.36.189"
not ClientRequestHost: "chicovel380.kingfish.chat"
not ClientRequestReferer: ""`;

const FILTER_INFO_JSON = '{"fjcode":"()","fq":""}';

const queryGroups = [
  {
    key: "overview",
    label: "同步 / 总览",
    note: "最常用的统计入口，适合先看规模、域名分布、URL 分布。",
    queries: [
      {
        name: "白屏域名和数量统计",
        badge: "KV",
        description: "按域名聚合，并收集对应 path 列表，适合快速同步 KV。",
        sql: `${QUERY_FILTER}
| SELECT 
    regexp_extract(ClientRequestReferer, '^https?://([^/]+)', 1) as domain,
    array_agg(DISTINCT split_part(regexp_extract(ClientRequestReferer, '^https?://[^/]+/(.*)', 1), '?', 1)) as paths,
    count(1)
GROUP BY 
    domain
ORDER BY count(1) DESC`,
      },
      {
        name: "白屏 URL 和数量统计",
        badge: "KV",
        description: "按完整 URL 聚合，方便快速定位异常落点。",
        sql: `${QUERY_FILTER}
| SELECT 
    split_part(ClientRequestReferer, '?', 1) as CleanReferer,
    count(1)
GROUP BY 
    CleanReferer
ORDER BY count(1) DESC`,
      },
      {
        name: "基础查询",
        badge: "Detail",
        description: "查看每次白屏上报携带的 debug_info、UA、IP 和时间。",
        sql: `${QUERY_FILTER}
| SELECT 
    ClientRequestReferer,
    ClientIP,
    ClientRequestUserAgent as UA,
    url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) as debug_info,
    date_format(from_unixtime(__time__), '%Y-%m-%d %H:%i:%s') as time
ORDER BY __time__ DESC`,
      },
      {
        name: "按错误类型分组",
        badge: "Summary",
        description: "把白屏按 JS 错误、资源失败、React 失败等类型统计。",
        sql: `${QUERY_FILTER}
| WITH base AS (
    SELECT
      url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) AS debug_info
    FROM log
  ),
  flags AS (
    SELECT
      debug_info,
      CASE
        WHEN debug_info LIKE '%"recent_js_errors":[%' AND debug_info NOT LIKE '%"recent_js_errors":[]%'
          THEN 1 ELSE 0
      END AS has_js_errors,
      CASE WHEN debug_info LIKE '%"assets_js_loaded":false%' THEN 1 ELSE 0 END AS assets_failed,
      CASE WHEN debug_info LIKE '%"assets_js_loaded":true%' THEN 1 ELSE 0 END AS assets_loaded,
      CASE WHEN debug_info LIKE '%/assets-t/%/index%.js?retry=3%' THEN 1 ELSE 0 END AS has_index_retry3,
      CASE WHEN debug_info LIKE '%.chunk.js%' THEN 1 ELSE 0 END AS has_chunk_script,
      CASE WHEN debug_info LIKE '%"react_loaded":false%' OR debug_info LIKE '%"react_dom_loaded":false%' THEN 1 ELSE 0 END AS react_not_loaded,
      CASE WHEN debug_info LIKE '%"failed_scripts":[]%' AND debug_info LIKE '%"recent_js_errors":[]%' AND debug_info LIKE '%"resource_status":[]%' THEN 1 ELSE 0 END AS is_status_empty,
      CASE WHEN debug_info LIKE '%"react_loaded":true%' AND debug_info LIKE '%"react_dom_loaded":true%' THEN 1 ELSE 0 END AS react_all_loaded,
      CASE WHEN debug_info LIKE '%"react_dom_loaded":false%' THEN 1 ELSE 0 END AS react_dom_false,
      CASE WHEN debug_info LIKE '%"failed_scripts":[]%' THEN 1 ELSE 0 END AS failed_scripts_empty
    FROM base
  ),
  typed AS (
    SELECT
      CASE
        WHEN has_js_errors = 1 THEN 'js_error'
        WHEN assets_failed = 1 AND has_index_retry3 = 1 THEN 'index_js_fail'
        WHEN assets_failed = 1 AND has_chunk_script = 1 THEN 'chunk_js_fail'
        WHEN react_not_loaded = 1 AND assets_loaded = 1 THEN 'react_fail'
        WHEN is_status_empty = 1 AND assets_loaded = 1 AND react_all_loaded = 1 THEN 'render_delay'
        WHEN react_dom_false = 1 AND failed_scripts_empty = 1 THEN 'false_old_code'
        ELSE 'other'
      END AS blank_type
    FROM flags
  )
  SELECT
    COUNT(*) AS total_blank,
    SUM(CASE WHEN blank_type = 'js_error' THEN 1 ELSE 0 END) AS js_error,
    SUM(CASE WHEN blank_type = 'index_js_fail' THEN 1 ELSE 0 END) AS index_js_fail,
    SUM(CASE WHEN blank_type = 'chunk_js_fail' THEN 1 ELSE 0 END) AS chunk_js_fail,
    SUM(CASE WHEN blank_type = 'react_fail' THEN 1 ELSE 0 END) AS react_fail,
    SUM(CASE WHEN blank_type = 'render_delay' THEN 1 ELSE 0 END) AS render_delay,
    SUM(CASE WHEN blank_type = 'false_old_code' THEN 1 ELSE 0 END) AS false_old_code,
    SUM(CASE WHEN blank_type = 'other' THEN 1 ELSE 0 END) AS other
  FROM typed`,
      },
    ],
  },
  {
    key: "alerts",
    label: "告警",
    note: "适合直接绑定你现有的 5 分钟阈值规则，支持一键批量打开。",
    queries: [
      {
        name: "白屏总量查询",
        badge: "Threshold",
        description: "对应 5 分钟 40/50/60 次阈值，先看整体白屏规模。",
        sql: `${QUERY_FILTER}
| SELECT count(*) AS total_blank`,
      },
      {
        name: "白屏域名数查询",
        badge: "Threshold",
        description: "对应 5 分钟 15/20/30 个域名阈值，聚焦影响面。",
        sql: `${QUERY_FILTER}
| SELECT count(DISTINCT regexp_extract(ClientRequestReferer, '^https?://([^/]+)', 1)) AS blank_domains`,
      },
      {
        name: "js_error 告警查询",
        badge: "P0-P2",
        description: "统计存在 recent_js_errors 的白屏次数。",
        sql: `${QUERY_FILTER}
| SELECT count(*)
  FROM (
    SELECT
      url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) AS debug_info
    FROM log
  )
  WHERE debug_info NOT LIKE '%"recent_js_errors":[]%'`,
      },
      {
        name: "assets_js_fail 告警查询",
        badge: "P0-P2",
        description: "统计 assets_js_loaded 为 false 的白屏次数。",
        sql: `${QUERY_FILTER}
| SELECT count(*)
  FROM (
    SELECT
      url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) AS debug_info
    FROM log
  )
  WHERE debug_info LIKE '%"assets_js_loaded":false%'`,
      },
      {
        name: "react_fail 告警查询",
        badge: "P0-P2",
        description: "统计 React/ReactDOM 未加载但业务 assets 已加载的白屏。",
        sql: `${QUERY_FILTER}
| SELECT
    count(*)
  FROM (
    SELECT
      url_decode(
        regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)
      ) AS debug_info
    FROM log
  )
  WHERE
    (
      debug_info LIKE '%"react_loaded":false%'
      OR debug_info LIKE '%"react_dom_loaded":false%'
    )
    AND debug_info LIKE '%"assets_js_loaded":true%'`,
      },
      {
        name: "综合异常告警查询",
        badge: "P0-P2",
        description: "合并 JS 错误、assets 失败、React 失败三类白屏。",
        sql: `${QUERY_FILTER}
| SELECT count(*)
FROM (
  SELECT
    url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) AS debug_info
  FROM log
)
WHERE debug_info LIKE '%"assets_js_loaded":false%'
   OR debug_info LIKE '%"react_loaded":false%'
   OR debug_info LIKE '%"react_dom_loaded":false%'
   OR debug_info NOT LIKE '%"recent_js_errors":[]%'`,
      },
    ],
  },
  {
    key: "attribution",
    label: "具体归因",
    note: "按优先级拆分白屏原因，适合做人工核查和真实白屏归因。",
    queries: [
      {
        name: "有 JS 错误的白屏",
        badge: "Root Cause",
        description: "recent_js_errors 不为空，优先判为 JS 运行时错误。",
        sql: `${QUERY_FILTER}
| SELECT * FROM (
    SELECT 
        ClientRequestReferer,
        ClientIP,
        ClientRequestUserAgent as UA,
        url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) as debug_info,
        date_format(from_unixtime(__time__), '%Y-%m-%d %H:%i:%s') as time,
        __time__ 
    FROM log
) 
WHERE json_array_length(json_extract(debug_info, '$.recent_js_errors')) > 0
ORDER BY __time__ DESC`,
      },
      {
        name: "模板入口 JS 加载失败",
        badge: "Root Cause",
        description: "识别 /assets-t/.../index*.js?retry=3 的失败记录。",
        sql: `${QUERY_FILTER}
| SELECT * FROM (
    SELECT 
        ClientRequestReferer,
        ClientIP,
        ClientRequestUserAgent as UA,
        url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) as debug_info,
        date_format(from_unixtime(__time__), '%Y-%m-%d %H:%i:%s') as time,
        __time__ 
    FROM log
) 
WHERE 
    debug_info LIKE '%/assets-t/%/index%.js?retry=3%'
ORDER BY __time__ DESC`,
      },
      {
        name: "模板 chunk.js 加载失败",
        badge: "Root Cause",
        description: "检查 failed_scripts 中是否出现 chunk.js 加载失败。",
        sql: `${QUERY_FILTER}
| SELECT * FROM (
    SELECT 
        ClientRequestReferer,
        ClientIP,
        ClientRequestUserAgent as UA,
        url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) as debug_info,
        date_format(from_unixtime(__time__), '%Y-%m-%d %H:%i:%s') as time,
        __time__ 
    FROM log
) 
WHERE 
    json_format(json_extract(debug_info, '$.failed_scripts')) LIKE '%.chunk.js%'
ORDER BY __time__ DESC`,
      },
      {
        name: "React 资源加载失败",
        badge: "Root Cause",
        description: "React/ReactDOM 未加载，且 failed_scripts 出现 react 资源重试 3 次。",
        sql: `${QUERY_FILTER}
| SELECT * FROM (
    SELECT 
        ClientRequestReferer,
        ClientIP,
        ClientRequestUserAgent as UA,
        url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) as debug_info,
        date_format(from_unixtime(__time__), '%Y-%m-%d %H:%i:%s') as time,
        __time__ 
    FROM log
) 
WHERE 
    (debug_info LIKE '%"react_loaded":false%' OR debug_info LIKE '%"react_dom_loaded":false%')
    AND json_format(json_extract(debug_info, '$.failed_scripts')) LIKE '%react%.js?retry=3%'
    AND json_extract_scalar(debug_info, '$.assets_js_loaded') = 'true'
    AND debug_info NOT LIKE '%/assets-t/%/index%.js?retry=3%'
ORDER BY __time__ DESC`,
      },
      {
        name: "未知原因但上报白屏",
        badge: "Low Pri",
        description: "没有 failed_scripts / recent_js_errors / resource_status，疑似特殊无头场景。",
        sql: `${QUERY_FILTER}
| SELECT * FROM (
    SELECT 
        ClientRequestReferer,
        ClientIP,
        ClientRequestUserAgent as UA,
        url_decode(regexp_extract(ClientRequestURI, 'debug_info=([^&]*)', 1)) as debug_info,
        date_format(from_unixtime(__time__), '%Y-%m-%d %H:%i:%s') as time,
        __time__ 
    FROM log
) 
WHERE 
    debug_info LIKE '%"failed_scripts":[]%'
    AND debug_info LIKE '%"recent_js_errors":[]%'
    AND debug_info LIKE '%"resource_status":[]%'
    AND debug_info LIKE '%"assets_js_loaded":true%'
    AND debug_info LIKE '%"react_loaded":true%'
    AND debug_info LIKE '%"react_dom_loaded":true%'
ORDER BY __time__ DESC`,
      },
    ],
  },
];

const baseUrlInput = document.querySelector("#base-url");
const timePresetSelect = document.querySelector("#time-preset");
const startTimeInput = document.querySelector("#start-time");
const endTimeInput = document.querySelector("#end-time");
const queryGroupsNode = document.querySelector("#query-groups");
const toastNode = document.querySelector("#toast");

let toastTimer = null;

function toBase64(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function formatDateTimeLocal(date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  const hours = `${date.getHours()}`.padStart(2, "0");
  const minutes = `${date.getMinutes()}`.padStart(2, "0");
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function getTimeRange() {
  const now = new Date();
  const preset = timePresetSelect.value;
  const start = new Date(startTimeInput.value);
  const end = new Date(endTimeInput.value);

  if (preset === "custom") {
    return {
      start: Math.floor(start.getTime() / 1000),
      end: Math.floor(end.getTime() / 1000),
    };
  }

  const presets = {
    "5m": 5 * 60 * 1000,
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000,
  };

  return {
    start: Math.floor((now.getTime() - presets[preset]) / 1000),
    end: Math.floor(now.getTime() / 1000),
  };
}

function setPresetRange(preset) {
  const now = new Date();
  const durations = {
    "5m": 5 * 60 * 1000,
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000,
  };

  if (!durations[preset]) {
    return;
  }

  startTimeInput.value = formatDateTimeLocal(new Date(now.getTime() - durations[preset]));
  endTimeInput.value = formatDateTimeLocal(now);
  timePresetSelect.value = preset;
  syncActivePreset();
}

function syncActivePreset() {
  document.querySelectorAll(".tag-btn").forEach((button) => {
    button.classList.toggle("active", button.dataset.preset === timePresetSelect.value);
  });
}

function showToast(message) {
  toastNode.textContent = message;
  toastNode.classList.add("show");

  if (toastTimer) {
    window.clearTimeout(toastTimer);
  }

  toastTimer = window.setTimeout(() => {
    toastNode.classList.remove("show");
  }, 1800);
}

function buildSlsUrl(sql) {
  const { start, end } = getTimeRange();
  const params = new URLSearchParams({
    encode: "base64",
    queryString: toBase64(sql),
    filterInfo: toBase64(FILTER_INFO_JSON),
    queryTimeType: "99",
    startTime: String(start),
    endTime: String(end),
  });

  return `${baseUrlInput.value}?${params.toString()}`;
}

async function copyText(value, successMessage) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
  } else {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "absolute";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    document.body.removeChild(textarea);
  }
  showToast(successMessage);
}

function renderGroups() {
  const groupTemplate = document.querySelector("#group-template");
  const cardTemplate = document.querySelector("#card-template");

  queryGroups.forEach((group) => {
    const groupFragment = groupTemplate.content.cloneNode(true);
    const groupNode = groupFragment.querySelector(".group");
    const cardsNode = groupFragment.querySelector(".cards");

    groupNode.dataset.groupKey = group.key;
    groupFragment.querySelector(".group-kicker").textContent = group.label;
    groupFragment.querySelector("h3").textContent = `${group.queries.length} 条预设`;
    groupFragment.querySelector(".group-note").textContent = group.note;

    group.queries.forEach((query) => {
      const cardFragment = cardTemplate.content.cloneNode(true);
      const cardNode = cardFragment.querySelector(".query-card");
      const previewShell = cardFragment.querySelector(".query-preview-shell");
      const toggleButton = cardFragment.querySelector(".action-toggle-preview");
      cardNode.dataset.queryName = query.name;

      cardFragment.querySelector("h4").textContent = query.name;
      cardFragment.querySelector(".card-desc").textContent = query.description;
      const badgeNode = cardFragment.querySelector(".badge");
      badgeNode.textContent = query.badge;
      badgeNode.dataset.badge = query.badge;
      cardFragment.querySelector(".query-preview").textContent = query.sql;

      toggleButton.addEventListener("click", () => {
        const expanded = previewShell.classList.toggle("expanded");
        previewShell.classList.toggle("collapsed", !expanded);
        const textSpan = toggleButton.querySelector(".toggle-text");
        if (textSpan) {
          textSpan.textContent = expanded ? "收起 SQL" : "展开更多";
        } else {
          toggleButton.textContent = expanded ? "收起 SQL" : "展开更多";
        }
      });

      cardFragment
        .querySelector(".action-open")
        .addEventListener("click", () => window.open(buildSlsUrl(query.sql), "_blank", "noopener"));

      cardFragment
        .querySelector(".action-copy-query")
        .addEventListener("click", () => copyText(query.sql, `已复制 SQL: ${query.name}`));

      cardFragment
        .querySelector(".action-copy-link")
        .addEventListener("click", () => copyText(buildSlsUrl(query.sql), `已复制链接: ${query.name}`));

      cardsNode.appendChild(cardFragment);
    });

    queryGroupsNode.appendChild(groupFragment);
  });
}

function getAlertQueries() {
  return queryGroups.find((group) => group.key === "alerts").queries;
}

function attachEvents() {
  timePresetSelect.addEventListener("change", () => {
    if (timePresetSelect.value !== "custom") {
      setPresetRange(timePresetSelect.value);
      return;
    }
    syncActivePreset();
  });

  [startTimeInput, endTimeInput].forEach((input) => {
    input.addEventListener("change", () => {
      timePresetSelect.value = "custom";
      syncActivePreset();
    });
  });

  document.querySelectorAll(".tag-btn").forEach((button) => {
    button.addEventListener("click", () => setPresetRange(button.dataset.preset));
  });

  // Scroll to Top logic
  const scrollTopBtn = document.querySelector("#scroll-to-top");
  if (scrollTopBtn) {
    window.addEventListener("scroll", () => {
      if (window.scrollY > 300) {
        scrollTopBtn.classList.add("visible");
      } else {
        scrollTopBtn.classList.remove("visible");
      }
    });

    scrollTopBtn.addEventListener("click", () => {
      window.scrollTo({
        top: 0,
        behavior: "smooth",
      });
    });
  }
}

function init() {
  setPresetRange("24h");
  renderGroups();
  attachEvents();
}

init();
