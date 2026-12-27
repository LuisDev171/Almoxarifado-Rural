/* Almoxarifado Rural | dados, regras de estoque e sincronização.
   Tudo é salvo primeiro no aparelho (funciona sem internet) e sincroniza com a nuvem (Supabase) quando há login e sinal. */
var Almox = (function () {
  var K = "agro-almox-v1", D, CFG = window.AGRO_CONFIG || {}, DIA = 86400000;
  var CATS = ["Sementes", "Fertilizantes", "Defensivos", "Combustível e lubrificantes", "Peças e manutenção", "Ferramentas e EPI", "Ração e sal mineral", "Outros"];
  var UNID = ["kg", "L", "sc", "t", "un", "cx", "m"];
  var TIPOS = { entrada: "Entrada", saida: "Saída", ajuste: "Contagem" };
  var USOS = ["Plantio", "Adubação", "Aplicação", "Manutenção de máquina", "Consumo do rebanho", "Outro"];
  var ROLES = { dono: "Dono", gerente: "Gerente", campo: "Campo" };
  var AVISO_DIAS = 30;
  var estado = { sync: "", msg: "", rodando: false };

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
  }
  function novo() { return { cfg: { nome: "" }, itens: [], movimentos: [], outbox: [], lastSync: "", sess: null, modo: "" }; }
  function carregar() { try { var x = JSON.parse(localStorage.getItem(K)); if (x && x.cfg && Array.isArray(x.itens) && Array.isArray(x.movimentos)) { x.outbox = x.outbox || []; return x; } } catch (e) {} return novo(); }
  function salvar() { try { localStorage.setItem(K, JSON.stringify(D)); return true; } catch (e) { return false; } }
  D = carregar();

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pad(n) { return String(n).padStart(2, "0"); }
  function iso(ts) { var d = new Date(ts); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function hoje() { return iso(Date.now()); }
  function mais(data, dias) { return iso(new Date(data + "T12:00:00").getTime() + dias * DIA); }
  function valida(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || "") && iso(new Date(s + "T12:00:00")) === s; }
  function dataBr(s) { return valida(s) ? s.slice(8) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : ""; }
  function num(v) { var t = String(v == null ? "" : v).trim(); if (t.indexOf(",") >= 0) t = t.replace(/\./g, "").replace(",", "."); else if (/^[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, ""); var n = parseFloat(t); return isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : 0; }
  function numS(v) { var t = String(v == null ? "" : v).trim(), neg = /^-/.test(t); return (neg ? -1 : 1) * num(neg ? t.slice(1) : t); }
  function r2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function rs(v) { return "R$ " + r2(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fmt(v) { return Number(v).toLocaleString("pt-BR", { maximumFractionDigits: 3 }); }

  /* ---------- perfil e permissões ---------- */
  function perfil() { return D.sess && D.sess.perfil ? D.sess.perfil : { role: "dono", nome: "", propriedade_id: "local" }; }
  function role() { return perfil().role; }
  function gestao() { var r = role(); return r === "dono" || r === "gerente"; }
  function pode(acao) {
    if (acao === "saida") return true;
    return gestao(); // item, entrada, contagem, editar, custo
  }
  function propId() { return perfil().propriedade_id; }
  function nuvemConfigurada() { return !!(CFG.url && CFG.anon); }
  function logado() { return !!(D.sess && D.sess.token); }
  function modo() { return D.modo; }
  function setModo(m) { D.modo = m; salvar(); }
  function marca(tabela, id) { if (!D.outbox.some(function (o) { return o.t === tabela && o.id === id; })) D.outbox.push({ t: tabela, id: id }); }
  function agora() { return new Date().toISOString(); }

  /* ---------- cálculo de estoque ----------
     Ordem dos movimentos: data, depois entradas antes de saídas, depois horário do servidor.
     Custo médio ponderado móvel. Saídas consomem primeiro o lote que vence antes (FEFO). */
  function ordem(a, b) {
    var ra = (a.tipo === "entrada" || (a.tipo === "ajuste" && a.qtd > 0)) ? 0 : 1, rb = (b.tipo === "entrada" || (b.tipo === "ajuste" && b.qtd > 0)) ? 0 : 1;
    if (a.data !== b.data) return a.data < b.data ? -1 : 1; if (ra !== rb) return ra - rb;
    if (a.updated_at !== b.updated_at) return a.updated_at < b.updated_at ? -1 : 1; return a.id < b.id ? -1 : 1;
  }
  var cacheC = null, cacheV = -1, ver = 0, vm = {};
  function tocou() { ver++; }
  function calc() {
    if (cacheC && cacheV === ver) return cacheC;
    vm = {}; var por = {}; D.itens.forEach(function (i) { if (!i.deleted) por[i.id] = { saldo: 0, valor: 0, medio: 0, lotes: [], movs: [], negativo: false }; });
    D.movimentos.filter(function (m) { return !m.deleted && por[m.item_id]; }).sort(ordem).forEach(function (m) {
      var x = por[m.item_id], q = m.qtd;
      if (m.tipo === "entrada" || (m.tipo === "ajuste" && q > 0)) {
        var cu = m.tipo === "entrada" ? m.custo_unit : x.medio;
        x.valor += q * cu; x.saldo += q; x.medio = x.saldo > 0 ? x.valor / x.saldo : cu;
        x.lotes.push({ lote: m.lote || (m.tipo === "ajuste" ? "Contagem" : ""), validade: m.validade || "", rest: q, custo: cu, data: m.data });
        vm[m.id] = r2(q * cu);
      } else {
        var s = Math.abs(q), custoSaida = s * x.medio; x.valor -= custoSaida; x.saldo -= s; vm[m.id] = r2(custoSaida);
        var ls = x.lotes.filter(function (l) { return l.rest > 0; }).sort(function (a, b) { var va = a.validade || "9999", vb = b.validade || "9999"; return va < vb ? -1 : va > vb ? 1 : (a.data < b.data ? -1 : 1); }), falta = s;
        ls.forEach(function (l) { if (falta <= 0) return; var t = Math.min(l.rest, falta); l.rest = r3(l.rest - t); falta = r3(falta - t); });
        if (x.saldo < 0 || falta > 0) x.negativo = true; if (x.saldo <= 0) x.valor = 0;
      }
      x.movs.push(m);
    });
    Object.keys(por).forEach(function (k) { var x = por[k]; x.saldo = r3(x.saldo); x.valor = r2(Math.max(0, x.valor)); x.negativo = x.saldo < 0; x.lotes = x.lotes.filter(function (l) { return l.rest > 0; }); x.movs.reverse(); });
    cacheC = por; cacheV = ver; return por;
  }
  function itens() { calc(); return D.itens.filter(function (i) { return !i.deleted; }).sort(function (a, b) { return a.nome.localeCompare(b.nome, "pt-BR", { numeric: true }); }); }
  function item(id) { return D.itens.find(function (i) { return i.id === id; }); }
  function pos(id) { return calc()[id] || { saldo: 0, valor: 0, medio: 0, lotes: [], movs: [], negativo: false }; }
  function situacao(i) { var s = pos(i.id).saldo; if (s < 0) return "neg"; if (s === 0) return "zero"; if (i.minimo > 0 && s <= i.minimo) return "baixo"; return "ok"; }
  function alertas() {
    var h = hoje(), lim = mais(h, AVISO_DIAS), baixos = [], venc = [], negs = [];
    itens().forEach(function (i) {
      var p = pos(i.id), s = situacao(i);
      if (s === "neg") negs.push({ item: i, saldo: p.saldo }); else if (s === "baixo" || (s === "zero" && i.minimo > 0)) baixos.push({ item: i, saldo: p.saldo, falta: r3(Math.max(i.minimo - p.saldo, 0)) });
      p.lotes.forEach(function (l) { if (l.validade && l.validade <= lim) venc.push({ item: i, lote: l.lote, validade: l.validade, rest: l.rest, vencido: l.validade < h }); });
    });
    venc.sort(function (a, b) { return a.validade < b.validade ? -1 : 1; });
    return { baixos: baixos, venc: venc, negs: negs, total: baixos.length + venc.length + negs.length };
  }
  function resumo() { var t = 0, n = 0; itens().forEach(function (i) { t += pos(i.id).valor; n++; }); return { valor: r2(t), n: n, alertas: alertas().total }; }
  function consumo(de, ate) {
    calc(); var porDest = {}, total = 0;
    D.movimentos.forEach(function (m) { if (m.deleted || m.tipo !== "saida" || m.data < de || m.data > ate || !item(m.item_id) || item(m.item_id).deleted) return; var k = m.destino || "Sem destino"; porDest[k] = (porDest[k] || 0) + (vm[m.id] || 0); total += vm[m.id] || 0; });
    return { total: r2(total), lista: Object.keys(porDest).map(function (k) { return { destino: k, v: r2(porDest[k]) }; }).sort(function (a, b) { return b.v - a.v; }) };
  }
  function destinos() { var s = {}; D.movimentos.forEach(function (m) { if (m.destino && !m.deleted) s[m.destino] = 1; }); return Object.keys(s).sort(); }
  function movimentos(f) {
    f = f || {}; calc();
    return D.movimentos.filter(function (m) { return !m.deleted && item(m.item_id) && !item(m.item_id).deleted && (!f.item || m.item_id === f.item) && (!f.tipo || m.tipo === f.tipo); }).sort(function (a, b) { return -ordem(a, b); });
  }

  /* ---------- cadastro e movimentação ---------- */
  function dadosItem(d) { return { nome: String(d.nome || "").trim().slice(0, 60), categoria: CATS.indexOf(d.categoria) >= 0 ? d.categoria : "Outros", unidade: UNID.indexOf(d.unidade) >= 0 ? d.unidade : "un", minimo: num(d.minimo), local: String(d.local || "").trim().slice(0, 40), obs: String(d.obs || "").trim().slice(0, 200) }; }
  function itemAdd(d) {
    if (!pode("item")) return { erro: "Seu perfil não pode cadastrar itens." };
    var x = dadosItem(d); if (!x.nome) return { erro: "Digite o nome do item." };
    if (itens().some(function (i) { return i.nome.toLowerCase() === x.nome.toLowerCase(); })) return { erro: "Já existe um item com esse nome." };
    var i = { id: uuid(), propriedade_id: propId(), nome: x.nome, categoria: x.categoria, unidade: x.unidade, minimo: x.minimo, local: x.local, obs: x.obs, deleted: false, updated_at: agora() };
    D.itens.push(i); marca("itens", i.id); tocou(); salvar(); return { item: i };
  }
  function itemUpd(id, d) {
    if (!pode("item")) return { erro: "Seu perfil não pode editar itens." }; var i = item(id); if (!i) return { erro: "Item não encontrado." };
    var x = dadosItem(d); if (!x.nome) return { erro: "Digite o nome do item." };
    if (itens().some(function (o) { return o.id !== id && o.nome.toLowerCase() === x.nome.toLowerCase(); })) return { erro: "Já existe um item com esse nome." };
    i.nome = x.nome; i.categoria = x.categoria; i.unidade = x.unidade; i.minimo = x.minimo; i.local = x.local; i.obs = x.obs; i.updated_at = agora(); marca("itens", id); tocou(); salvar(); return { ok: true };
  }
  function itemDel(id) {
    if (!pode("item")) return false; var i = item(id); if (!i) return false; i.deleted = true; i.updated_at = agora(); marca("itens", id);
    D.movimentos.forEach(function (m) { if (m.item_id === id && !m.deleted) { m.deleted = true; m.updated_at = agora(); marca("movimentos", m.id); } }); tocou(); salvar(); return true;
  }
  function movAdd(d) {
    var i = item(d.item); if (!i || i.deleted) return { erro: "Escolha o item." };
    var tipo = TIPOS[d.tipo] ? d.tipo : ""; if (!tipo) return { erro: "Escolha o tipo do movimento." };
    if (tipo === "saida" ? !pode("saida") : !pode("entrada")) return { erro: "Seu perfil só pode dar baixa no estoque." };
    if (!valida(d.data)) return { erro: "Escolha a data." };
    var p = pos(i.id), q, cu = 0, val = "";
    if (tipo === "ajuste") { var cont = String(d.contagem == null ? "" : d.contagem).trim(); if (cont === "") return { erro: "Digite a quantidade contada." }; q = r3(num(cont) - p.saldo); if (q === 0) return { erro: "A contagem é igual ao saldo do sistema." }; }
    else { q = num(d.qtd); if (!(q > 0)) return { erro: "Digite a quantidade." }; }
    if (tipo === "saida" && q > p.saldo) return { erro: "Saldo insuficiente: há " + fmt(p.saldo) + " " + i.unidade + "." };
    if (tipo === "entrada") { cu = r2(num(d.custo_unit)); if (!(cu > 0)) return { erro: "Digite o custo por " + i.unidade + "." }; if (d.validade) { if (!valida(d.validade)) return { erro: "Validade inválida." }; val = d.validade; } }
    var m = { id: uuid(), propriedade_id: propId(), item_id: i.id, tipo: tipo, data: d.data, qtd: tipo === "saida" ? q : q, custo_unit: cu, fornecedor: String(d.fornecedor || "").trim().slice(0, 60), nf: String(d.nf || "").trim().slice(0, 30), lote: String(d.lote || "").trim().slice(0, 30), validade: val, destino: String(d.destino || "").trim().slice(0, 60), responsavel: String(d.responsavel || "").trim().slice(0, 40), obs: String(d.obs || "").trim().slice(0, 200), deleted: false, updated_at: agora() };
    D.movimentos.push(m); marca("movimentos", m.id); tocou(); salvar(); return { mov: m };
  }
  function movDel(id) { if (!pode("editar")) return false; var m = D.movimentos.find(function (x) { return x.id === id; }); if (!m) return false; m.deleted = true; m.updated_at = agora(); marca("movimentos", id); tocou(); salvar(); return true; }

  function csvEstoque() {
    var L = [["Item", "Categoria", "Unidade", "Saldo", "Mínimo", "Situação", "Custo médio (R$)", "Valor em estoque (R$)", "Local"]], sit = { ok: "OK", baixo: "Abaixo do mínimo", zero: "Zerado", neg: "Saldo negativo" };
    itens().forEach(function (i) { var p = pos(i.id); L.push([i.nome, i.categoria, i.unidade, String(p.saldo).replace(".", ","), String(i.minimo).replace(".", ","), sit[situacao(i)], pode("custo") ? String(r2(p.medio)).replace(".", ",") : "", pode("custo") ? String(p.valor).replace(".", ",") : "", i.local]); });
    return planilha(L);
  }
  function csvMov() {
    var L = [["Data", "Item", "Tipo", "Quantidade", "Unidade", "Custo unitário (R$)", "Fornecedor", "NF", "Lote", "Validade", "Destino", "Responsável", "Observação"]];
    movimentos().slice().reverse().forEach(function (m) { var i = item(m.item_id); L.push([dataBr(m.data), i ? i.nome : "", TIPOS[m.tipo], String(m.qtd).replace(".", ","), i ? i.unidade : "", pode("custo") && m.tipo === "entrada" ? String(m.custo_unit).replace(".", ",") : "", m.fornecedor, m.nf, m.lote, dataBr(m.validade), m.destino, m.responsavel, m.obs]); });
    return planilha(L);
  }
  function planilha(L) { return "\ufeff" + L.map(function (r) { return r.map(function (c) { c = String(c); if (/^[=+\-@]/.test(c)) c = "'" + c; return '"' + c.replace(/"/g, '""') + '"'; }).join(";"); }).join("\r\n"); }
  function listaCompras() {
    var a = alertas().baixos; if (!a.length) return "";
    return "Lista de compras - " + (D.cfg.nome || "Fazenda") + "\n" + a.map(function (x) { return "- " + x.item.nome + ": falta " + fmt(x.falta) + " " + x.item.unidade + " (tem " + fmt(x.saldo) + ", mínimo " + fmt(x.item.minimo) + ")"; }).join("\n");
  }

  /* ---------- nuvem ---------- */
  function ping(m) { estado.msg = m; if (Almox.onEstado) Almox.onEstado(); }
  function http(met, caminho, corpo, extra, semAuth) {
    var h = { "apikey": CFG.anon, "Content-Type": "application/json" };
    if (!semAuth && D.sess) h.Authorization = "Bearer " + D.sess.token;
    Object.keys(extra || {}).forEach(function (k) { h[k] = extra[k]; });
    return fetch(CFG.url.replace(/\/$/, "") + caminho, { method: met, headers: h, body: corpo ? JSON.stringify(corpo) : undefined }).then(function (r) {
      return r.text().then(function (tx) { var j = null; try { j = tx ? JSON.parse(tx) : null; } catch (e) {} if (!r.ok) { var er = new Error((j && (j.msg || j.message || j.error_description || j.error)) || ("Erro " + r.status)); er.status = r.status; throw er; } return j; });
    });
  }
  function comRenovacao(f) {
    return f().catch(function (e) {
      if (e.status === 401 && D.sess && D.sess.refresh) return renovar().then(f);
      throw e;
    });
  }
  function renovar() {
    return http("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: D.sess.refresh }, null, true).then(function (j) { D.sess.token = j.access_token; D.sess.refresh = j.refresh_token || D.sess.refresh; salvar(); }).catch(function (e) { D.sess = null; salvar(); throw e; });
  }
  function carregarPerfil() {
    return http("GET", "/rest/v1/perfis?id=eq." + encodeURIComponent(D.sess.user.id) + "&select=nome,role,propriedade_id").then(function (l) {
      if (!l || !l[0]) throw new Error("Seu usuário ainda não está ligado a uma propriedade.");
      D.sess.perfil = l[0]; salvar();
      return http("GET", "/rest/v1/propriedades?id=eq." + l[0].propriedade_id + "&select=nome").then(function (p) { if (p && p[0]) { D.cfg.nome = p[0].nome; salvar(); } });
    });
  }
  function entrar(email, senha) {
    if (!nuvemConfigurada()) return Promise.reject(new Error("A nuvem ainda não foi configurada."));
    return http("POST", "/auth/v1/token?grant_type=password", { email: email, password: senha }, null, true).then(function (j) {
      D.sess = { token: j.access_token, refresh: j.refresh_token, user: { id: j.user.id, email: j.user.email } }; D.modo = "nuvem"; salvar();
      return carregarPerfil();
    }).then(function () { return sincronizar(); });
  }
  function criarConta(email, senha, nome) {
    if (!nuvemConfigurada()) return Promise.reject(new Error("A nuvem ainda não foi configurada."));
    return http("POST", "/auth/v1/signup", { email: email, password: senha, data: { nome: nome || "" } }, null, true).then(function (j) {
      if (!j || !j.access_token) throw new Error("Conta criada. Confirme o e-mail e depois entre.");
      D.sess = { token: j.access_token, refresh: j.refresh_token, user: { id: j.user.id, email: j.user.email } }; D.modo = "nuvem"; salvar();
      return carregarPerfil();
    }).then(function () { return sincronizar(); });
  }
  function sair() { D.sess = null; D.modo = ""; D.lastSync = ""; D.outbox = []; D.itens = []; D.movimentos = []; tocou(); salvar(); }
  function pendentes() { return D.outbox.length; }

  function empurrar(tabela) {
    var ids = D.outbox.filter(function (o) { return o.t === tabela; }).map(function (o) { return o.id; });
    if (!ids.length) return Promise.resolve();
    var lista = D[tabela].filter(function (r) { return ids.indexOf(r.id) >= 0; });
    var feitos = [];
    function lote(i) {
      if (i >= lista.length) return Promise.resolve();
      var parte = lista.slice(i, i + 50);
      return comRenovacao(function () { return http("POST", "/rest/v1/" + tabela + "?on_conflict=id", parte.map(function (r) { var c = {}; Object.keys(r).forEach(function (k) { if (k !== "updated_at") c[k] = r[k]; }); return c; }), { Prefer: "resolution=merge-duplicates,return=minimal" }); })
        .then(function () { parte.forEach(function (r) { feitos.push(r.id); }); return lote(i + 50); });
    }
    return lote(0).then(function () { D.outbox = D.outbox.filter(function (o) { return !(o.t === tabela && feitos.indexOf(o.id) >= 0); }); salvar(); });
  }
  function puxar(tabela) {
    var q = "/rest/v1/" + tabela + "?select=*&order=updated_at.asc&limit=1000" + (D.lastSync ? "&updated_at=gt." + encodeURIComponent(D.lastSync) : "");
    return comRenovacao(function () { return http("GET", q); }).then(function (linhas) {
      var maior = D.lastSync;
      (linhas || []).forEach(function (r) {
        if (r.updated_at > maior) maior = r.updated_at;
        if (D.outbox.some(function (o) { return o.t === tabela && o.id === r.id; })) return;
        if (tabela === "movimentos") { r.qtd = Number(r.qtd); r.custo_unit = Number(r.custo_unit); r.validade = r.validade || ""; }
        if (tabela === "itens") r.minimo = Number(r.minimo);
        var i = D[tabela].findIndex(function (x) { return x.id === r.id; });
        if (i >= 0) D[tabela][i] = r; else D[tabela].push(r);
        tocou();
      });
      return { maior: maior, n: (linhas || []).length };
    });
  }
  function sincronizar() {
    if (!nuvemConfigurada() || !logado() || estado.rodando) return Promise.resolve(false);
    if (typeof navigator !== "undefined" && navigator.onLine === false) { estado.sync = "offline"; ping("Sem internet. Os dados ficam salvos neste aparelho."); return Promise.resolve(false); }
    estado.rodando = true; estado.sync = "sincronizando"; ping("Sincronizando...");
    return empurrar("itens").then(function () { return empurrar("movimentos"); })
      .then(function () { return puxar("itens"); }).then(function (a) { return puxar("movimentos").then(function (b) { var m = a.maior > b.maior ? a.maior : b.maior; if (m > D.lastSync) D.lastSync = m; salvar(); }); })
      .then(function () { tocou(); estado.sync = "ok"; estado.rodando = false; ping("Sincronizado"); return true; })
      .catch(function (e) { estado.rodando = false; estado.sync = "erro"; ping(e.status === 401 ? "Sessão expirada. Entre de novo." : "Não sincronizou: " + e.message); return false; });
  }


  /* ---------- exemplos (só modo local) ---------- */
  function demo() {
    function dd(n) { return iso(Date.now() - n * DIA); } function fut(n) { return iso(Date.now() + n * DIA); }
    function I(n, c, u, min, loc) { var r = itemAdd({ nome: n, categoria: c, unidade: u, minimo: min, local: loc }); return r.item || itens().find(function (i) { return i.nome === n; }); }
    var ureia = I("Ureia 45%", "Fertilizantes", "kg", 2000, "Galpão 1"), map = I("Fosfato MAP", "Fertilizantes", "kg", 3000, "Galpão 1"), soja = I("Semente de soja", "Sementes", "kg", 1500, "Galpão 2"),
      herb = I("Herbicida glifosato", "Defensivos", "L", 60, "Depósito de defensivos"), fung = I("Fungicida", "Defensivos", "L", 40, "Depósito de defensivos"), dies = I("Óleo diesel S10", "Combustível e lubrificantes", "L", 500, "Tanque"),
      filtro = I("Filtro de óleo trator", "Peças e manutenção", "un", 4, "Oficina"), sal = I("Sal mineral", "Ração e sal mineral", "sc", 20, "Galpão 2");
    function E(it, dias, q, cu, forn, lote, val) { movAdd({ item: it.id, tipo: "entrada", data: dd(dias), qtd: q, custo_unit: cu, fornecedor: forn, lote: lote, validade: val || "" }); }
    function Sd(it, dias, q, dest, resp) { movAdd({ item: it.id, tipo: "saida", data: dd(dias), qtd: q, destino: dest, responsavel: resp }); }
    E(ureia, 40, 9000, 2.5, "Agro Sul", "U-118", fut(300)); Sd(ureia, 25, 3250, "Adubação - Talhão 2", "Marcos"); Sd(ureia, 10, 1900, "Adubação - Talhão 4", "Marcos");
    E(map, 55, 18000, 4.5, "Agro Sul", "M-77", fut(400)); Sd(map, 30, 4800, "Adubação - Talhão 1", "Marcos"); Sd(map, 22, 6100, "Adubação - Talhão 3", "Marcos");
    E(soja, 70, 6000, 6, "Sementes Vale", "S-2026", fut(200)); Sd(soja, 60, 2400, "Plantio - Talhão 1", "Seu Jair"); Sd(soja, 56, 3050, "Plantio - Talhão 3", "Seu Jair");
    E(herb, 35, 120, 90, "Casa do Produtor", "G-441", fut(20)); Sd(herb, 9, 26, "Aplicação - Talhão 2", "Marcos"); Sd(herb, 5, 40, "Aplicação - Talhão 4", "Marcos");
    E(fung, 30, 200, 120, "Casa do Produtor", "F-90", dd(6)); Sd(fung, 18, 48, "Aplicação - Talhão 1", "Marcos"); Sd(fung, 12, 100, "Aplicação - Talhão 3", "Marcos");
    E(dies, 20, 7000, 6.2, "Posto Rural", "", ""); Sd(dies, 15, 1800, "Máquinas", "Seu Jair"); Sd(dies, 6, 2900, "Máquinas", "Seu Jair");
    E(filtro, 45, 6, 85, "Mecânica do Zé", "", ""); Sd(filtro, 20, 3, "Manutenção de máquina", "Seu Jair");
    E(sal, 25, 40, 135, "Agro Sul", "", ""); Sd(sal, 4, 14, "Consumo do rebanho", "Marcos");
    D.cfg.nome = D.cfg.nome || "Fazenda Santa Luzia"; salvar();
  }
  function limparTudo() { D = novo(); tocou(); salvar(); }

  return { CATS: CATS, UNID: UNID, TIPOS: TIPOS, USOS: USOS, ROLES: ROLES, AVISO_DIAS: AVISO_DIAS, esc: esc, hoje: hoje, valida: valida, dataBr: dataBr, num: num, numS: numS, rs: rs, fmt: fmt, mais: mais,
    D: function () { return D; }, salvar: salvar, estado: estado, perfil: perfil, role: role, pode: pode, nuvemConfigurada: nuvemConfigurada, logado: logado, modo: modo, setModo: setModo,
    itens: itens, item: item, pos: pos, situacao: situacao, alertas: alertas, resumo: resumo, consumo: consumo, destinos: destinos, movimentos: movimentos,
    itemAdd: itemAdd, itemUpd: itemUpd, itemDel: itemDel, movAdd: movAdd, movDel: movDel, csvEstoque: csvEstoque, csvMov: csvMov, listaCompras: listaCompras,
    entrar: entrar, criarConta: criarConta, sair: sair, sincronizar: sincronizar, pendentes: pendentes, demo: demo, limparTudo: limparTudo, onEstado: null,
    exportar: function () { return JSON.stringify({ cfg: D.cfg, itens: D.itens, movimentos: D.movimentos }); },
    importar: function (t) { var x = JSON.parse(t); if (!x || !Array.isArray(x.itens) || !Array.isArray(x.movimentos)) throw new Error("arquivo inválido"); D.itens = x.itens; D.movimentos = x.movimentos; D.cfg = x.cfg || D.cfg; D.outbox = []; D.itens.forEach(function (r) { marca("itens", r.id); }); D.movimentos.forEach(function (r) { marca("movimentos", r.id); }); tocou(); salvar(); } };
})();
