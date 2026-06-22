/* ============================================================
   CONTROL DE CUENTAS — Lógica de la aplicación
   Conecta al mismo backend de Google Apps Script / Google Sheets
   ============================================================ */

(function () {
  "use strict";

  /* ---------- 1. CONFIGURACIÓN (tu backend actual) ---------- */
  const API_URL =
    "https://script.google.com/macros/s/AKfycbxTcBsfwfjeFESZLZH25D1xNXSXzf0g183_ykDxbyMMdh1_5yyEYV9woZDInwq_F6A/exec";
  const TOKEN = "WMC_2026_TOKEN_8891";
  const LOCALE = "es-CR";
  const CURRENCY = "CRC";

  /* ---------- 2. UTILIDADES ---------- */
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function fmt(n) {
    return Number(n || 0).toLocaleString(LOCALE, {
      style: "currency",
      currency: CURRENCY,
    });
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = String(s ?? "");
    return div.innerHTML;
  }

  function norm(s) {
    return String(s ?? "").toLowerCase();
  }

  function debounce(fn, delay) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), delay);
    };
  }

  function personaLabel(tipo, nombre) {
    if (tipo === "OTRA" && nombre) return nombre;
    return "Mía";
  }

  /* ---------- 3. TOAST ---------- */
  const toastEl = $("#toast");
  function showToast(message, variant) {
    toastEl.textContent = message;
    toastEl.className = "toast is-visible" + (variant ? ` is-${variant}` : "");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(
      () => toastEl.classList.remove("is-visible"),
      3000,
    );
  }

  /* ---------- 4. ESTADO ---------- */
  let proveedores = [];
  let cuentas = [];
  let pagos = [];

  /* ---------- 5. CAPA DE API (mismo contrato que el backend actual) ---------- */
  async function safeJson(r) {
    const t = await r.text();
    try {
      return JSON.parse(t);
    } catch {
      throw new Error(`Respuesta no válida del servidor (${r.status}).`);
    }
  }

  async function apiGet(action) {
    const url = `${API_URL}?action=${encodeURIComponent(action)}&token=${encodeURIComponent(TOKEN)}`;
    const r = await fetch(url);
    return await safeJson(r);
  }

  // Se mantiene el formato x-www-form-urlencoded del backend original.
  async function apiPost(action, data) {
    const form = new URLSearchParams();
    form.append("action", action);
    form.append("token", TOKEN);
    form.append("data", JSON.stringify(data || {}));

    try {
      const r = await fetch(API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        },
        body: form.toString(),
      });
      const t = await r.text();
      try {
        return JSON.parse(t);
      } catch {
        // Apps Script a veces no devuelve JSON limpio tras un redirect.
        // Se asume éxito (igual que el backend original) pero se marca
        // como "no confirmado" para que la UI lo comunique con honestidad.
        return { ok: true, assumed: true };
      }
    } catch (err) {
      return {
        ok: false,
        error: "No se pudo contactar el servidor. Revisa tu conexión.",
      };
    }
  }

  /* ---------- 6. CARGA INICIAL ---------- */
  function calcularResumenLocal() {
    const total_monto = cuentas.reduce((s, c) => s + Number(c.monto || 0), 0);
    const total_abonos = pagos.reduce((s, p) => s + Number(p.abono || 0), 0);
    const total_saldo = cuentas.reduce(
      (s, c) => s + Number(c.saldo_actual || 0),
      0,
    );
    return { total_monto, total_abonos, total_saldo };
  }

  async function loadAll({ silent } = {}) {
    setRefreshing(true);
    if (!silent) setListsLoading(true);

    try {
      // allSettled: no aborta si una petición falla — cada resultado
      // tiene { status: "fulfilled"|"rejected", value|reason }
      const [rProv, rCta, rPag, rRep] = await Promise.allSettled([
        apiGet("listProveedores"),
        apiGet("listCuentas"),
        apiGet("listPagos"),
        apiGet("reporte"),
      ]);

      // Los tres listados son críticos; si fallan sí mostramos error
      const p = rProv.status === "fulfilled" ? rProv.value : null;
      const c = rCta.status === "fulfilled" ? rCta.value : null;
      const g = rPag.status === "fulfilled" ? rPag.value : null;
      const rep = rRep.status === "fulfilled" ? rRep.value : null;

      if (!p?.ok) throw new Error(p?.error || "Error al cargar proveedores.");
      if (!c?.ok) throw new Error(c?.error || "Error al cargar cuentas.");
      if (!g?.ok) throw new Error(g?.error || "Error al cargar abonos.");

      proveedores = p.data || [];
      cuentas = c.data || [];
      pagos = g.data || [];

      // Ocultar banner si había uno de un intento anterior

      // Si reporte falló (ej. #ERROR! en hoja), calculamos KPIs localmente
      const resumen = rep?.ok ? rep.resumen : calcularResumenLocal();

      renderKpis(resumen);
      renderProveedores();
      renderCuentas();
      renderPagos();
      renderDashboard();
      fillSelects();

      $("#last-sync").textContent =
        "Actualizado " +
        new Intl.DateTimeFormat(LOCALE, {
          hour: "2-digit",
          minute: "2-digit",
        }).format(new Date());
    } catch (err) {
      console.error(err);
      if (silent) {
        showToast("No se pudo sincronizar. Intenta refrescar.", "warning");
      }
    } finally {
      setRefreshing(false);
      setListsLoading(false);
    }
  }

  function setRefreshing(isLoading) {
    $("#btn-refresh").classList.toggle("is-loading", isLoading);
    $("#btn-refresh").disabled = isLoading;
  }

  function setListsLoading(isLoading) {
    ["list-cuentas", "list-pagos", "list-proveedores"].forEach((id) => {
      $("#" + id).classList.toggle("is-loading", isLoading);
    });
  }

  function renderKpis(resumen) {
    $("#kpi-monto").textContent = fmt(resumen.total_monto);
    $("#kpi-abono").textContent = fmt(resumen.total_abonos);
    $("#kpi-saldo").textContent = fmt(resumen.total_saldo);
    $("#kpi-cuentas").textContent = String(cuentas.length);

    const monto = Number(resumen.total_monto || 0);
    const abonos = Number(resumen.total_abonos || 0);
    const rate =
      monto > 0 ? Math.min(100, Math.round((abonos / monto) * 100)) : 0;
    $("#rate-fill").style.width = rate + "%";
    $("#rate-label").textContent = `${rate}% cobrado`;
  }

  /* ---------- 7. SELECTS DINÁMICOS ---------- */
  function fillSelects() {
    const selProv = $("#cuenta-proveedor");
    const activeProvs = proveedores.filter(
      (x) => (x.estado || "ACTIVO") === "ACTIVO",
    );
    selProv.innerHTML =
      `<option value="">Selecciona…</option>` +
      activeProvs
        .map(
          (x) =>
            `<option value="${escapeHtml(x.proveedor_id)}" data-contacto="${escapeHtml(x.contacto || "")}" data-proveedor="${escapeHtml(x.proveedor || "")}">${escapeHtml(x.proveedor || "")}</option>`,
        )
        .join("");

    const selCta = $("#pago-cuenta");
    const sorted = [...cuentas].sort(
      (a, b) => Number(b.saldo_actual || 0) - Number(a.saldo_actual || 0),
    );
    selCta.innerHTML =
      `<option value="">Selecciona…</option>` +
      sorted
        .map((x) => {
          const persona = personaLabel(x.persona_tipo, x.persona_nombre);
          const saldo = Number(x.saldo_actual || 0);
          const label = `${x.proveedor || ""} · ${x.articulo || ""} · ${persona} — Saldo: ${fmt(saldo)}${saldo <= 0 ? " ✓" : ""}`;
          return `<option value="${escapeHtml(x.cuenta_id)}">${escapeHtml(label)}</option>`;
        })
        .join("");
  }

  function cuentaInfoById(cuenta_id) {
    const c = cuentas.find((x) => x.cuenta_id === cuenta_id);
    if (!c) return { proveedor: "", articulo: "", persona: "", saldo: 0 };
    return {
      proveedor: c.proveedor || "",
      articulo: c.articulo || "",
      persona: personaLabel(c.persona_tipo, c.persona_nombre),
      saldo: c.saldo_actual || 0,
    };
  }

  /* ---------- 8. RENDER: PROVEEDORES ---------- */
  function renderProveedores() {
    const q = norm($("#search-proveedores").value);
    const rows = proveedores.filter((x) =>
      norm(`${x.proveedor} ${x.contacto} ${x.estado}`).includes(q),
    );

    $("#tbody-proveedores").innerHTML = rows
      .map((x) => {
        const estado = x.estado || "ACTIVO";
        const badgeClass =
          estado === "INACTIVO" ? "badge--muted" : "badge--success";
        return `
          <tr>
            <td data-label="Proveedor"><strong>${escapeHtml(x.proveedor || "")}</strong></td>
            <td data-label="Contacto">${escapeHtml(x.contacto || "—")}</td>
            <td data-label="Estado"><span class="badge ${badgeClass}">${escapeHtml(estado)}</span></td>
            <td class="data-table__actions-col">
              <div class="row-actions">
                <button type="button" class="row-action" data-edit-proveedor="${x.proveedor_id}" aria-label="Editar proveedor">${iconEdit}</button>
                <button type="button" class="row-action row-action--danger" data-delete-proveedor="${x.proveedor_id}" data-name="${escapeHtml(x.proveedor || "")}" aria-label="Eliminar proveedor">${iconTrash}</button>
              </div>
            </td>
          </tr>`;
      })
      .join("");

    toggleEmpty("empty-proveedores", rows.length === 0);
  }

  /* ---------- 9. RENDER: CUENTAS ---------- */
  function renderCuentas() {
    const q = norm($("#search-cuentas").value);
    const onlyPending = $("#filter-pendientes").checked;

    const rows = cuentas
      .filter((x) => {
        const persona = personaLabel(x.persona_tipo, x.persona_nombre);
        return norm(`${x.proveedor} ${x.articulo} ${persona}`).includes(q);
      })
      .filter((x) => !onlyPending || Number(x.saldo_actual || 0) > 0)
      .sort(
        (a, b) => Number(b.saldo_actual || 0) - Number(a.saldo_actual || 0),
      );

    $("#tbody-cuentas").innerHTML = rows
      .map((x) => {
        const persona = personaLabel(x.persona_tipo, x.persona_nombre);
        const monto = Number(x.monto || 0);
        const saldo = Number(x.saldo_actual || 0);
        const pct =
          monto > 0
            ? Math.min(100, Math.round(((monto - saldo) / monto) * 100))
            : 0;
        const state = saldo <= 0 ? "paid" : pct === 0 ? "pending" : "partial";

        return `
          <tr>
            <td data-label="Proveedor"><strong>${escapeHtml(x.proveedor || "")}</strong></td>
            <td data-label="Artículo">${escapeHtml(x.articulo || "")}</td>
            <td data-label="Persona"><span class="badge badge--info">${escapeHtml(persona)}</span></td>
            <td data-label="Monto" class="cell-amount">${fmt(monto)}</td>
            <td data-label="Saldo">
              <div class="cell-saldo balance--${state}">
                <span class="cell-saldo__value">${fmt(saldo)}</span>
                <div class="balance-bar"><div class="balance-bar__fill" style="width:${pct}%"></div></div>
              </div>
            </td>
            <td data-label="Fecha">${escapeHtml(x.fecha_compra || "")}</td>
            <td class="data-table__actions-col">
              <div class="row-actions">
                <button type="button" class="row-action" data-edit-cuenta="${x.cuenta_id}" aria-label="Editar cuenta">${iconEdit}</button>
                <button type="button" class="row-action row-action--danger" data-delete-cuenta="${x.cuenta_id}" data-name="${escapeHtml(x.articulo || "")}" aria-label="Eliminar cuenta">${iconTrash}</button>
              </div>
            </td>
          </tr>`;
      })
      .join("");

    toggleEmpty("empty-cuentas", rows.length === 0);
  }

  /* ---------- 10. RENDER: PAGOS ---------- */
  function renderPagos() {
    const q = norm($("#search-pagos").value);

    const rows = pagos
      .map((p) => {
        const info = cuentaInfoById(p.cuenta_id);
        return {
          ...p,
          _prov: p.proveedor || info.proveedor,
          _art: info.articulo,
          _per: info.persona,
        };
      })
      .filter((x) =>
        norm(
          `${x._prov} ${x._art} ${x._per} ${x.nota || ""} ${x.fecha_abono || ""}`,
        ).includes(q),
      )
      .sort((a, b) =>
        String(b.fecha_abono || "").localeCompare(String(a.fecha_abono || "")),
      );

    $("#tbody-pagos").innerHTML = rows
      .map(
        (x) => `
          <tr>
            <td data-label="Proveedor"><strong>${escapeHtml(x._prov || "")}</strong></td>
            <td data-label="Artículo">${escapeHtml(x._art || "")}</td>
            <td data-label="Persona"><span class="badge badge--info">${escapeHtml(x._per || "")}</span></td>
            <td data-label="Abono" class="cell-amount">${fmt(x.abono)}</td>
            <td data-label="Fecha">${escapeHtml(x.fecha_abono || "")}</td>
            <td data-label="Nota">${escapeHtml(x.nota || "—")}</td>
            <td class="data-table__actions-col">
              <div class="row-actions">
                <button type="button" class="row-action" data-edit-pago="${x.pago_id}" aria-label="Editar abono">${iconEdit}</button>
                <button type="button" class="row-action row-action--danger" data-delete-pago="${x.pago_id}" data-name="${escapeHtml(x._art || "abono")}" aria-label="Eliminar abono">${iconTrash}</button>
              </div>
            </td>
          </tr>`,
      )
      .join("");

    toggleEmpty("empty-pagos", rows.length === 0);
  }

  function toggleEmpty(emptyId, isEmpty) {
    $("#" + emptyId).hidden = !isEmpty;
  }

  const iconEdit = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const iconTrash = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-9 0 1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" stroke="currentColor" stroke-width="1.7" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const iconCoin = `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.7" fill="none"/><path d="M12 8v8M9.5 9.5h3.2a1.8 1.8 0 1 1 0 3.6H9.5" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round"/></svg>`;

  /* ---------- 10b. DASHBOARD: agregaciones y gráficas ---------- */
  let chartEstado = null;
  let chartProveedores = null;
  let chartAbonosMes = null;

  function cssVar(name) {
    return getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
  }

  function cuentaState(c) {
    const monto = Number(c.monto || 0);
    const saldo = Number(c.saldo_actual || 0);
    if (saldo <= 0) return "paid";
    if (monto > 0 && saldo < monto) return "partial";
    return "pending";
  }

  function computeEstadoCounts() {
    const counts = { paid: 0, partial: 0, pending: 0 };
    cuentas.forEach((c) => counts[cuentaState(c)]++);
    return counts;
  }

  function computeTopProveedoresSaldo(limit) {
    const totals = new Map();
    cuentas.forEach((c) => {
      const saldo = Number(c.saldo_actual || 0);
      if (saldo <= 0) return;
      const name = c.proveedor || "Sin proveedor";
      totals.set(name, (totals.get(name) || 0) + saldo);
    });
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
  }

  function computeAbonosPorMes(monthsBack) {
    const totals = new Map();
    pagos.forEach((p) => {
      const d = new Date(p.fecha_abono);
      if (isNaN(d)) return;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      totals.set(key, (totals.get(key) || 0) + Number(p.abono || 0));
    });

    const months = [];
    const cursor = new Date();
    cursor.setDate(1);
    for (let i = monthsBack - 1; i >= 0; i--) {
      const d = new Date(cursor.getFullYear(), cursor.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const label = new Intl.DateTimeFormat(LOCALE, { month: "short" })
        .format(d)
        .replace(".", "");
      months.push({
        key,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        total: totals.get(key) || 0,
      });
    }
    return months;
  }

  function compactCurrency(n) {
    return new Intl.NumberFormat(LOCALE, {
      style: "currency",
      currency: CURRENCY,
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(n);
  }

  function renderDashboard() {
    renderTopDeudas();
    renderActividadReciente();
    // Las gráficas de Chart.js se dibujan solo cuando la librería está lista
    if (typeof Chart !== "undefined") {
      renderEstadoChart();
      renderProveedoresChart();
      renderAbonosMesChart();
    } else {
      // Chart.js todavía cargando (conexión lenta en móvil) → reintentamos
      const scriptEl = document.querySelector('script[src*="chart.js"]');
      if (scriptEl) {
        scriptEl.addEventListener(
          "load",
          () => {
            renderEstadoChart();
            renderProveedoresChart();
            renderAbonosMesChart();
          },
          { once: true },
        );
      }
    }
  }

  function renderEstadoChart() {
    try {
      _renderEstadoChart();
    } catch (e) {
      console.warn("Chart estado:", e);
    }
  }
  function renderProveedoresChart() {
    try {
      _renderProveedoresChart();
    } catch (e) {
      console.warn("Chart proveedores:", e);
    }
  }
  function renderAbonosMesChart() {
    try {
      _renderAbonosMesChart();
    } catch (e) {
      console.warn("Chart abonos:", e);
    }
  }

  function _renderEstadoChart() {
    const counts = computeEstadoCounts();
    const total = counts.paid + counts.partial + counts.pending;
    $("#empty-chart-estado").hidden = total > 0;
    $("#chart-estado").closest(".dash-card__chart").hidden = total === 0;

    const legend = [
      {
        key: "paid",
        label: "Pagadas",
        color: cssVar("--color-success"),
        dot: "dot--paid",
      },
      {
        key: "partial",
        label: "Parciales",
        color: cssVar("--color-accent"),
        dot: "dot--partial",
      },
      {
        key: "pending",
        label: "Pendientes",
        color: cssVar("--color-danger"),
        dot: "dot--pending",
      },
    ];
    $("#legend-estado").innerHTML = legend
      .map(
        (l) =>
          `<li><span class="dot ${l.dot}"></span>${l.label}: <strong>${counts[l.key]}</strong></li>`,
      )
      .join("");

    if (total === 0) {
      if (chartEstado) {
        chartEstado.destroy();
        chartEstado = null;
      }
      return;
    }

    const data = {
      labels: legend.map((l) => l.label),
      datasets: [
        {
          data: legend.map((l) => counts[l.key]),
          backgroundColor: legend.map((l) => l.color),
          borderWidth: 0,
        },
      ],
    };

    if (chartEstado) {
      chartEstado.data = data;
      chartEstado.update();
    } else {
      chartEstado = new Chart($("#chart-estado"), {
        type: "doughnut",
        data,
        options: {
          maintainAspectRatio: false,
          cutout: "68%",
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: { label: (ctx) => ` ${ctx.label}: ${ctx.parsed}` },
            },
          },
        },
      });
    }
  }

  function _renderProveedoresChart() {
    const top = computeTopProveedoresSaldo(5);
    $("#empty-chart-proveedores").hidden = top.length > 0;
    $("#chart-proveedores").closest(".dash-card__chart").hidden =
      top.length === 0;

    if (top.length === 0) {
      if (chartProveedores) {
        chartProveedores.destroy();
        chartProveedores = null;
      }
      return;
    }

    const data = {
      labels: top.map(([name]) =>
        name.length > 16 ? name.slice(0, 15) + "…" : name,
      ),
      datasets: [
        {
          data: top.map(([, total]) => total),
          backgroundColor: cssVar("--color-primary"),
          borderRadius: 6,
          maxBarThickness: 22,
        },
      ],
    };

    if (chartProveedores) {
      chartProveedores.data = data;
      chartProveedores.update();
    } else {
      chartProveedores = new Chart($("#chart-proveedores"), {
        type: "bar",
        data,
        options: {
          indexAxis: "y",
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (ctx) => ` ${fmt(ctx.parsed.x)}` } },
          },
          scales: {
            x: {
              ticks: {
                callback: (v) => compactCurrency(v),
                font: { family: "IBM Plex Mono" },
              },
              grid: { color: cssVar("--color-border") },
            },
            y: { grid: { display: false } },
          },
        },
      });
    }
  }

  function _renderAbonosMesChart() {
    const months = computeAbonosPorMes(6);
    const hasData = months.some((m) => m.total > 0);
    $("#empty-chart-abonos").hidden = hasData;
    $("#chart-abonos-mes").closest(".dash-card__chart").hidden = !hasData;

    if (!hasData) {
      if (chartAbonosMes) {
        chartAbonosMes.destroy();
        chartAbonosMes = null;
      }
      return;
    }

    const data = {
      labels: months.map((m) => m.label),
      datasets: [
        {
          data: months.map((m) => m.total),
          backgroundColor: cssVar("--color-success"),
          borderRadius: 6,
          maxBarThickness: 36,
        },
      ],
    };

    if (chartAbonosMes) {
      chartAbonosMes.data = data;
      chartAbonosMes.update();
    } else {
      chartAbonosMes = new Chart($("#chart-abonos-mes"), {
        type: "bar",
        data,
        options: {
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (ctx) => ` ${fmt(ctx.parsed.y)}` } },
          },
          scales: {
            y: {
              ticks: {
                callback: (v) => compactCurrency(v),
                font: { family: "IBM Plex Mono" },
              },
              grid: { color: cssVar("--color-border") },
            },
            x: { grid: { display: false } },
          },
        },
      });
    }
  }

  function renderTopDeudas() {
    const pending = cuentas
      .filter((c) => Number(c.saldo_actual || 0) > 0)
      .sort((a, b) => Number(b.saldo_actual) - Number(a.saldo_actual))
      .slice(0, 5);

    toggleEmpty("empty-deudas", pending.length === 0);
    $("#top-deudas").innerHTML = pending
      .map((c) => {
        const monto = Number(c.monto || 0);
        const saldo = Number(c.saldo_actual || 0);
        const pct =
          monto > 0
            ? Math.min(100, Math.round(((monto - saldo) / monto) * 100))
            : 0;
        return `
          <li class="rank-item" data-jump-provider="${escapeHtml(c.proveedor || "")}">
            <div class="rank-item__top">
              <span class="rank-item__name">${escapeHtml(c.proveedor || "")} · ${escapeHtml(c.articulo || "")}</span>
              <span class="rank-item__amount">${fmt(saldo)}</span>
            </div>
            <div class="balance-bar"><div class="balance-bar__fill" style="width:${pct}%;background:${cssVar("--color-danger")}"></div></div>
          </li>`;
      })
      .join("");
  }

  function renderActividadReciente() {
    const recent = [...pagos]
      .sort((a, b) =>
        String(b.fecha_abono || "").localeCompare(String(a.fecha_abono || "")),
      )
      .slice(0, 5);

    toggleEmpty("empty-actividad", recent.length === 0);
    $("#actividad-reciente").innerHTML = recent
      .map((p) => {
        const info = cuentaInfoById(p.cuenta_id);
        const provider = p.proveedor || info.proveedor || "Proveedor eliminado";
        return `
          <li class="activity-item" data-jump-provider="${escapeHtml(provider)}" data-jump-tab="pagos">
            <span class="activity-item__icon">${iconCoin}</span>
            <span class="activity-item__body">
              <span class="activity-item__title">${escapeHtml(provider)}${info.articulo ? " · " + escapeHtml(info.articulo) : ""}</span>
              <span class="activity-item__meta">${escapeHtml(p.fecha_abono || "")}</span>
            </span>
            <span class="activity-item__amount">+${fmt(p.abono)}</span>
          </li>`;
      })
      .join("");
  }

  /* ---------- 11. TABS ---------- */
  function activateTab(name) {
    $$(".tab").forEach((t) =>
      t.setAttribute("aria-selected", String(t.dataset.tab === name)),
    );
    $$(".panel-tab").forEach((panel) => {
      const match = panel.id === "panel-" + name;
      panel.hidden = !match;
      if (match) {
        panel.classList.remove("panel-fade");
        void panel.offsetWidth; // reinicia la animación
        panel.classList.add("panel-fade");
      }
    });
  }

  function initTabs() {
    $$(".tab").forEach((tab) => {
      tab.addEventListener("click", () => activateTab(tab.dataset.tab));
    });
  }

  // Salta a una pestaña y precarga un texto de búsqueda (usado desde el Dashboard)
  function jumpToTab(name, searchValue) {
    activateTab(name);
    $$(".tab").forEach((t) => {
      if (t.dataset.tab === name) t.focus();
    });
    if (searchValue !== undefined) {
      const input = $("#search-" + name);
      if (input) {
        input.value = searchValue;
        input.dispatchEvent(new Event("input"));
      }
    }
  }

  /* ---------- 12. DIÁLOGOS GENÉRICOS ---------- */
  function openDialog(dlg) {
    clearErrors(dlg);
    dlg.showModal();
  }
  function closeDialog(dlg) {
    dlg.close();
  }

  $$(".dialog").forEach((dlg) => {
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) closeDialog(dlg);
    });
    dlg
      .querySelectorAll("[data-close]")
      .forEach((btn) => btn.addEventListener("click", () => closeDialog(dlg)));
  });

  function setFieldError(id, hasError) {
    const input = $("#" + id);
    const msg = document.querySelector(`[data-error-for="${id}"]`);
    if (input) input.classList.toggle("has-error", hasError);
    if (msg) msg.hidden = !hasError;
  }

  function clearErrors(dlg) {
    dlg.querySelectorAll(".field__error").forEach((e) => (e.hidden = true));
    dlg
      .querySelectorAll(".has-error")
      .forEach((e) => e.classList.remove("has-error"));
  }

  async function withButtonLoading(btn, loadingText, fn) {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = loadingText;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  }

  /* ---------- 13. DIALOG: PROVEEDOR ---------- */
  const dlgProveedor = $("#dlg-proveedor");

  function openProveedorDialog(p = null) {
    $("#dlg-proveedor-title").textContent = p
      ? "Editar proveedor"
      : "Nuevo proveedor";
    $("#proveedor-id").value = p?.proveedor_id || "";
    $("#proveedor-nombre").value = p?.proveedor || "";
    $("#proveedor-contacto").value = p?.contacto || "";
    $("#proveedor-estado").value = p?.estado || "ACTIVO";
    openDialog(dlgProveedor);
  }

  $("#btn-new-proveedor").addEventListener("click", () =>
    openProveedorDialog(),
  );

  $("#form-proveedor").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const nombre = $("#proveedor-nombre").value.trim();
    setFieldError("proveedor-nombre", !nombre);
    if (!nombre) return;

    const id = $("#proveedor-id").value.trim();
    const data = {
      proveedor_id: id || undefined,
      proveedor: nombre,
      contacto: $("#proveedor-contacto").value.trim(),
      estado: $("#proveedor-estado").value,
    };

    await withButtonLoading(
      $("#btn-save-proveedor"),
      "Guardando…",
      async () => {
        const r = id
          ? await apiPost("updateProveedor", data)
          : await apiPost("createProveedor", data);
        if (!r.ok) {
          showToast(r.error || "No se pudo guardar el proveedor.", "error");
          return;
        }
        closeDialog(dlgProveedor);
        showToast(
          r.assumed
            ? "Guardado (sin confirmación del servidor)."
            : "Proveedor guardado.",
          r.assumed ? "warning" : null,
        );
        await loadAll({ silent: true });
      },
    );
  });

  /* ---------- 14. DIALOG: CUENTA ---------- */
  const dlgCuenta = $("#dlg-cuenta");

  function openCuentaDialog(c = null) {
    $("#dlg-cuenta-title").textContent = c ? "Editar cuenta" : "Nueva cuenta";
    $("#cuenta-id").value = c?.cuenta_id || "";
    $("#cuenta-articulo").value = c?.articulo || "";
    $("#cuenta-monto").value = c?.monto || "";
    $("#cuenta-fecha").value =
      c?.fecha_compra || new Date().toISOString().slice(0, 10);
    $("#cuenta-proveedor").value = c?.proveedor_id || "";
    $("#cuenta-contacto").value = c?.contacto || "";
    $("#cuenta-persona-tipo").value = c?.persona_tipo || "MIA";
    $("#cuenta-persona-nombre").value = c?.persona_nombre || "";
    $("#cuenta-persona-nombre").disabled =
      $("#cuenta-persona-tipo").value !== "OTRA";
    openDialog(dlgCuenta);
  }

  $("#btn-new-cuenta").addEventListener("click", () => openCuentaDialog());

  $("#cuenta-proveedor").addEventListener("change", (e) => {
    const opt = e.target.selectedOptions[0];
    $("#cuenta-contacto").value = opt?.dataset?.contacto || "";
  });

  $("#cuenta-persona-tipo").addEventListener("change", () => {
    const tipo = $("#cuenta-persona-tipo").value;
    $("#cuenta-persona-nombre").disabled = tipo !== "OTRA";
    if (tipo !== "OTRA") $("#cuenta-persona-nombre").value = "";
  });

  $("#form-cuenta").addEventListener("submit", async (ev) => {
    ev.preventDefault();

    const proveedorId = $("#cuenta-proveedor").value;
    const articulo = $("#cuenta-articulo").value.trim();
    const monto = Number($("#cuenta-monto").value || 0);

    let valid = true;
    if (!proveedorId) {
      setFieldError("cuenta-proveedor", true);
      valid = false;
    } else setFieldError("cuenta-proveedor", false);
    if (!articulo) {
      setFieldError("cuenta-articulo", true);
      valid = false;
    } else setFieldError("cuenta-articulo", false);
    if (!monto || monto <= 0) {
      setFieldError("cuenta-monto", true);
      valid = false;
    } else setFieldError("cuenta-monto", false);
    if (!valid) return;

    const opt = $("#cuenta-proveedor").selectedOptions[0];
    const id = $("#cuenta-id").value.trim();
    const data = {
      cuenta_id: id || undefined,
      proveedor_id: proveedorId,
      proveedor: opt?.dataset?.proveedor || "",
      contacto: $("#cuenta-contacto").value.trim(),
      articulo,
      monto,
      fecha_compra: $("#cuenta-fecha").value,
      persona_tipo: $("#cuenta-persona-tipo").value,
      persona_nombre: $("#cuenta-persona-nombre").value.trim(),
    };

    await withButtonLoading($("#btn-save-cuenta"), "Guardando…", async () => {
      const r = id
        ? await apiPost("updateCuenta", data)
        : await apiPost("createCuenta", data);
      if (!r.ok) {
        showToast(r.error || "No se pudo guardar la cuenta.", "error");
        return;
      }
      closeDialog(dlgCuenta);
      showToast(
        r.assumed
          ? "Guardado (sin confirmación del servidor)."
          : "Cuenta guardada.",
        r.assumed ? "warning" : null,
      );
      await loadAll({ silent: true });
    });
  });

  /* ---------- 15. DIALOG: PAGO ---------- */
  const dlgPago = $("#dlg-pago");

  function openPagoDialog(p = null, presetCuentaId) {
    $("#dlg-pago-title").textContent = p ? "Editar abono" : "Registrar abono";
    $("#pago-id").value = p?.pago_id || "";
    $("#pago-cuenta").value = p?.cuenta_id || presetCuentaId || "";
    $("#pago-abono").value = p?.abono || "";
    $("#pago-nota").value = p?.nota || "";
    openDialog(dlgPago);
  }

  $("#btn-new-pago").addEventListener("click", () => openPagoDialog());

  $("#form-pago").addEventListener("submit", async (ev) => {
    ev.preventDefault();

    const cuentaId = $("#pago-cuenta").value;
    const abono = Number($("#pago-abono").value || 0);

    let valid = true;
    if (!cuentaId) {
      setFieldError("pago-cuenta", true);
      valid = false;
    } else setFieldError("pago-cuenta", false);
    if (!abono || abono <= 0) {
      setFieldError("pago-abono", true);
      valid = false;
    } else setFieldError("pago-abono", false);
    if (!valid) return;

    const id = $("#pago-id").value.trim();
    const data = {
      pago_id: id || undefined,
      cuenta_id: cuentaId,
      abono,
      nota: $("#pago-nota").value.trim(),
    };

    await withButtonLoading($("#btn-save-pago"), "Guardando…", async () => {
      const r = id
        ? await apiPost("updatePago", data)
        : await apiPost("createPago", data);
      if (!r.ok) {
        showToast(r.error || "No se pudo guardar el abono.", "error");
        return;
      }
      closeDialog(dlgPago);
      showToast(
        r.assumed
          ? "Guardado (sin confirmación del servidor)."
          : "Abono registrado.",
        r.assumed ? "warning" : null,
      );
      await loadAll({ silent: true });
    });
  });

  /* ---------- 16. DIALOG: CONFIRMACIÓN / ELIMINAR ---------- */
  const dlgConfirm = $("#dlg-confirm");
  let confirmAction = null;

  function askConfirm(message, onAccept) {
    $("#confirm-message").textContent = message;
    confirmAction = onAccept;
    openDialog(dlgConfirm);
  }

  $("#btn-confirm-accept").addEventListener("click", async () => {
    const action = confirmAction;
    confirmAction = null;
    closeDialog(dlgConfirm);
    if (action) await action();
  });

  /* ---------- 17. DELEGACIÓN DE EVENTOS EN TABLAS Y DASHBOARD ---------- */
  document.addEventListener("click", (ev) => {
    const jump = ev.target.closest("[data-jump-provider]");
    if (jump) {
      const tab = jump.dataset.jumpTab || "cuentas";
      jumpToTab(tab, jump.dataset.jumpProvider);
      return;
    }

    const editProv = ev.target.closest("[data-edit-proveedor]");
    const delProv = ev.target.closest("[data-delete-proveedor]");
    const editCta = ev.target.closest("[data-edit-cuenta]");
    const delCta = ev.target.closest("[data-delete-cuenta]");
    const editPag = ev.target.closest("[data-edit-pago]");
    const delPag = ev.target.closest("[data-delete-pago]");

    if (editProv) {
      openProveedorDialog(
        proveedores.find(
          (x) => x.proveedor_id === editProv.dataset.editProveedor,
        ),
      );
    } else if (delProv) {
      const id = delProv.dataset.deleteProveedor;
      askConfirm(
        `¿Eliminar el proveedor "${delProv.dataset.name}"?`,
        async () => {
          const r = await apiPost("deleteProveedor", { proveedor_id: id });
          if (!r.ok)
            return showToast(r.error || "No se pudo eliminar.", "error");
          showToast("Proveedor eliminado.");
          await loadAll({ silent: true });
        },
      );
    } else if (editCta) {
      openCuentaDialog(
        cuentas.find((x) => x.cuenta_id === editCta.dataset.editCuenta),
      );
    } else if (delCta) {
      const id = delCta.dataset.deleteCuenta;
      askConfirm(
        `¿Eliminar la cuenta "${delCta.dataset.name}" y TODOS sus abonos?`,
        async () => {
          const r = await apiPost("deleteCuenta", { cuenta_id: id });
          if (!r.ok)
            return showToast(r.error || "No se pudo eliminar.", "error");
          showToast("Cuenta eliminada.");
          await loadAll({ silent: true });
        },
      );
    } else if (editPag) {
      openPagoDialog(pagos.find((x) => x.pago_id === editPag.dataset.editPago));
    } else if (delPag) {
      const id = delPag.dataset.deletePago;
      askConfirm(`¿Eliminar este abono?`, async () => {
        const r = await apiPost("deletePago", { pago_id: id });
        if (!r.ok) return showToast(r.error || "No se pudo eliminar.", "error");
        showToast("Abono eliminado.");
        await loadAll({ silent: true });
      });
    }
  });

  /* ---------- 18. BÚSQUEDA / FILTROS ---------- */
  $("#search-proveedores").addEventListener(
    "input",
    debounce(renderProveedores, 250),
  );
  $("#search-cuentas").addEventListener("input", debounce(renderCuentas, 250));
  $("#search-pagos").addEventListener("input", debounce(renderPagos, 250));
  $("#filter-pendientes").addEventListener("change", renderCuentas);

  /* ---------- 19. REFRESCAR ---------- */
  $("#btn-refresh").addEventListener("click", () => loadAll());

  /* ---------- 19b. SALUDO DEL DASHBOARD ---------- */
  function setGreeting() {
    const h = new Date().getHours();
    const saludo =
      h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches";
    $("#dashboard-greeting").textContent =
      `${saludo} — esto es lo que está pasando con tus cuentas.`;
  }

  /* ---------- 20. INICIO ---------- */
  initTabs();
  setGreeting();
  loadAll();
})();
