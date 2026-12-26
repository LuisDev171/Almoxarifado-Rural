(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); }, $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var esc = Almox.esc, rs = Almox.rs, fmt = Almox.fmt, app = $("#app");
  var S = { tab: "estoque", iid: null, form: null, q: "", fTipo: "", fItem: "", toastT: null, syncT: null, auth: "entrar" };
  var ICO = { "Sementes": "🌱", "Fertilizantes": "🧪", "Defensivos": "💧", "Combustível e lubrificantes": "⛽", "Peças e manutenção": "🔧", "Ferramentas e EPI": "🧤", "Ração e sal mineral": "🐄", "Outros": "📦" };
  var SIT = { ok: ["OK", "ok"], baixo: ["Baixo", "amb"], zero: ["Zerado", "red"], neg: ["Negativo", "neg"] };

  function toast(m) { var t = $("#toast"); t.textContent = m; t.hidden = false; clearTimeout(S.toastT); S.toastT = setTimeout(function () { t.hidden = true; }, 3500); }
  function marca(tab) { $$("#abas button").forEach(function (b) { if (b.dataset.tab === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }); }
  function ir(tab) { S.tab = tab; S.iid = S.form = null; marca(tab); pinta(); window.scrollTo(0, 0); }
  function precisaLogin() { return Almox.nuvemConfigurada() && !Almox.logado() && Almox.modo() !== "local"; }
  function tag(s) { return '<span class="tag ' + SIT[s][1] + '">' + SIT[s][0] + '</span>'; }

  function pinta() {
    $("#negocio").textContent = Almox.D().cfg.nome || (Almox.logado() ? "" : "Neste aparelho");
    $("#abas").classList.toggle("sem", precisaLogin());
    var n = Almox.alertas().total, b = $("#abas [data-tab=alertas]"); b.textContent = n ? "Alertas (" + n + ")" : "Alertas";
    chip();
    if (precisaLogin()) return telaLogin();
    if (S.form) return S.form.k === "item" ? formItem() : formMov();
    if (S.iid) return telaItem(Almox.item(S.iid));
    ({ estoque: telaEstoque, movimentos: telaMovimentos, alertas: telaAlertas, ajustes: telaAjustes })[S.tab]();
  }
  function chip() {
    var b = $("#sync"), e = Almox.estado;
    if (!Almox.logado()) { b.hidden = true; return; }
    var n = Almox.pendentes(), txt = e.sync === "sincronizando" ? "Sincronizando" : e.sync === "offline" ? "Sem internet" + (n ? " · " + n + " a enviar" : "") : e.sync === "erro" ? "Erro ao sincronizar" : n ? n + " a enviar" : "Sincronizado";
    b.hidden = false; b.className = "sync " + (e.sync || (n ? "offline" : "ok")); b.textContent = txt; b.title = e.msg || "";
  }
  Almox.onEstado = function () { chip(); if (!precisaLogin() && !S.form && !$("#app input:focus,#app select:focus,#app textarea:focus")) pinta(); };
  function agendaSync() { clearTimeout(S.syncT); if (Almox.logado()) S.syncT = setTimeout(function () { Almox.sincronizar(); }, 600); }

  /* ---------- login ---------- */
  function telaLogin() {
    var cria = S.auth === "criar";
    app.innerHTML = '<section class="bloco login"><h1>' + (cria ? "Criar conta da fazenda" : "Entrar") + '</h1><p class="sub">' + (cria ? "A primeira conta vira Dono e cria a propriedade. Funcionários são convidados depois." : "Use o e-mail e a senha que o dono cadastrou para você.") + '</p><p class="erro" id="erro" role="alert"></p>' +
      (cria ? '<label>Seu nome<input id="l-nome" autocomplete="name"></label>' : "") +
      '<label>E-mail<input id="l-email" type="email" autocomplete="username" inputmode="email"></label><label>Senha<input id="l-senha" type="password" autocomplete="' + (cria ? "new-password" : "current-password") + '"></label>' +
      '<button type="button" class="btn primary block" data-entrar>' + (cria ? "Criar conta" : "Entrar") + '</button><button type="button" class="btn leve block" data-troca>' + (cria ? "Já tenho conta" : "Primeira vez? Criar conta") + '</button><button type="button" class="btn leve block" data-local>Usar só neste aparelho</button><p class="dica">No modo "só neste aparelho" os dados não vão para a nuvem e não aparecem em outros celulares.</p></section>';
  }
  function fazLogin() {
    var em = $("#l-email").value.trim(), se = $("#l-senha").value, er = $("#erro"); er.textContent = "";
    if (!/^\S+@\S+\.\S+$/.test(em)) { er.textContent = "Digite um e-mail válido."; return; } if (se.length < 6) { er.textContent = "A senha precisa de pelo menos 6 caracteres."; return; }
    var b = $("[data-entrar]"); b.disabled = true; b.textContent = "Aguarde...";
    var p = S.auth === "criar" ? Almox.criarConta(em, se, ($("#l-nome") || {}).value) : Almox.entrar(em, se);
    p.then(function () { S.tab = "estoque"; pinta(); toast("Pronto, você está dentro."); }).catch(function (e) { er.textContent = e.message === "Invalid login credentials" ? "E-mail ou senha incorretos." : e.message; b.disabled = false; b.textContent = S.auth === "criar" ? "Criar conta" : "Entrar"; });
  }

  /* ---------- Estoque ---------- */
  function linhaItem(i) {
    var p = Almox.pos(i.id), s = Almox.situacao(i), v = p.lotes.some(function (l) { return l.validade && l.validade < Almox.hoje(); });
    return '<div class="row"><button type="button" class="item" data-item="' + i.id + '"><span class="ico" aria-hidden="true">' + (ICO[i.categoria] || "📦") + '</span><span class="tx"><b>' + esc(i.nome) + '</b><small>' + fmt(p.saldo) + ' ' + esc(i.unidade) + (i.local ? " · " + esc(i.local) : "") + '</small></span>' + (v ? '<span class="tag red">Vencido</span>' : tag(s)) + '</button><button type="button" class="mini" data-baixa="' + i.id + '" aria-label="Dar baixa em ' + esc(i.nome) + '">Baixa</button></div>';
  }
  function listaEstoque() {
    var q = S.q.trim().toLowerCase(), l = Almox.itens().filter(function (i) { return !q || i.nome.toLowerCase().indexOf(q) >= 0 || i.categoria.toLowerCase().indexOf(q) >= 0 || (i.local || "").toLowerCase().indexOf(q) >= 0; });
    return l.length ? l.map(linhaItem).join("") : '<div class="vazio"><p>Nenhum item encontrado.</p></div>';
  }
  function telaEstoque() {
    var r = Almox.resumo(), vazio = !Almox.itens().length;
    app.innerHTML = '<section class="cards"><div class="num"><b>' + r.n + '</b><span>itens</span></div>' + (Almox.pode("custo") ? '<div class="num"><b>' + rs(r.valor) + '</b><span>valor em estoque</span></div>' : '<div class="num"><b>—</b><span>valores só para a gestão</span></div>') + '<div class="num ' + (r.alertas ? "bad" : "ok") + '"><b>' + r.alertas + '</b><span>alertas</span></div></section>' +
      '<div class="topo2"><h1>Estoque</h1>' + (Almox.pode("item") ? '<button type="button" class="btn primary" data-novoitem>Novo item</button>' : "") + '</div>' +
      (vazio ? '<div class="vazio"><b>Cadastre o primeiro item</b><p>Sementes, adubo, defensivos, diesel, peças. Defina o estoque mínimo e o app avisa quando acabar.</p>' + (Almox.pode("item") ? '<div class="bt" style="justify-content:center"><button type="button" class="btn primary" data-novoitem>Novo item</button>' + (Almox.logado() ? "" : '<button type="button" class="btn" data-demo>Ver com exemplos</button>') + '</div>' : '<p>Peça ao dono ou gerente para cadastrar os itens.</p>') + '</div>' :
        '<div class="busca2"><input id="busca" type="search" placeholder="Buscar item, categoria ou local" value="' + esc(S.q) + '" aria-label="Buscar item"></div><div id="lista">' + listaEstoque() + '</div>');
  }
  function telaItem(i) {
    if (!i || i.deleted) { S.iid = null; return pinta(); }
    var p = Almox.pos(i.id), s = Almox.situacao(i), g = Almox.pode("custo"), h = Almox.hoje();
    app.innerHTML = '<div class="bar"><button type="button" class="btn" data-voltar>← Voltar</button></div><section class="bloco cab"><div class="topo2"><h1>' + esc(i.nome) + '</h1>' + tag(s) + '</div><p>' + esc(i.categoria) + (i.local ? " · " + esc(i.local) : "") + '</p><p class="big">' + fmt(p.saldo) + ' <small>' + esc(i.unidade) + '</small></p>' +
      '<p>' + (i.minimo ? "Mínimo: " + fmt(i.minimo) + " " + esc(i.unidade) : "Sem estoque mínimo definido") + '</p>' + (g ? '<div class="tres" style="margin-top:12px"><div><b>' + rs(p.medio) + '</b><span>custo médio por ' + esc(i.unidade) + '</span></div><div><b>' + rs(p.valor) + '</b><span>valor em estoque</span></div></div>' : "") +
      (i.obs ? '<p style="margin-top:8px">' + esc(i.obs) + '</p>' : "") + (Almox.pode("item") ? '<button type="button" class="btn leve" style="margin-top:10px" data-editem>Editar item</button>' : "") + '</section>' +
      '<div class="acoes"><button type="button" class="btn primary" data-baixa="' + i.id + '">Dar baixa</button>' + (Almox.pode("entrada") ? '<button type="button" class="btn" data-entrada="' + i.id + '">Registrar entrada (compra)</button><button type="button" class="btn leve" data-contagem="' + i.id + '">Fazer contagem do estoque</button>' : "") + '</div>' +
      (p.lotes.length ? '<h2 class="sec">Lotes e validade</h2><section class="bloco">' + p.lotes.map(function (l) { var venc = l.validade && l.validade < h, perto = l.validade && !venc && l.validade <= Almox.mais(h, Almox.AVISO_DIAS); return '<div class="lote"><span><b>' + fmt(l.rest) + ' ' + esc(i.unidade) + '</b><small>' + (l.lote ? "Lote " + esc(l.lote) : "Sem lote") + '</small></span>' + (l.validade ? '<span class="tag ' + (venc ? "red" : perto ? "amb" : "") + '">' + (venc ? "Vencido " : "Vence ") + Almox.dataBr(l.validade) + '</span>' : '<span class="tag">Sem validade</span>') + '</div>'; }).join("") + '</section>' : "") +
      '<h2 class="sec">Últimos movimentos</h2>' + (p.movs.length ? '<section class="bloco">' + p.movs.slice(0, 10).map(function (m) { return linhaMov(m, i, true); }).join("") + '</section>' : '<div class="vazio"><p>Nenhum movimento ainda.</p></div>') +
      (Almox.pode("item") ? '<div class="acoes" style="margin-top:16px"><button type="button" class="btn leve perigo" data-delitem>Excluir item</button></div>' : "");
  }
  function formItem() {
    var i = S.form.id ? Almox.item(S.form.id) : null;
    app.innerHTML = '<div class="bar"><button type="button" class="btn" data-cancelar>← Voltar</button></div><section class="bloco"><h1 style="margin-bottom:12px">' + (i ? "Editar item" : "Novo item") + '</h1><p class="erro" id="erro" role="alert"></p>' +
      '<label>Nome<input id="f-nome" maxlength="60" value="' + esc(i ? i.nome : "") + '" placeholder="Ex.: Ureia 45%"></label><label>Categoria<select id="f-cat">' + Almox.CATS.map(function (c) { return '<option' + (i && i.categoria === c ? " selected" : "") + '>' + esc(c) + '</option>'; }).join("") + '</select></label>' +
      '<div class="dupla"><label>Unidade<select id="f-un">' + Almox.UNID.map(function (u) { return '<option' + (i && i.unidade === u ? " selected" : "") + '>' + u + '</option>'; }).join("") + '</select></label><label>Estoque mínimo<input id="f-min" inputmode="decimal" value="' + esc(i && i.minimo ? String(i.minimo).replace(".", ",") : "") + '" placeholder="0"></label></div>' +
      '<label>Local de armazenagem<input id="f-loc" maxlength="40" value="' + esc(i ? i.local : "") + '" placeholder="Ex.: Galpão 1"></label><label>Observação<textarea id="f-obs" rows="2" maxlength="200">' + esc(i ? i.obs : "") + '</textarea></label><button type="button" class="btn primary block" data-salvaritem>Salvar item</button></section>';
  }

  /* ---------- Movimentos ---------- */
  function linhaMov(m, it, curto) {
    it = it || Almox.item(m.item_id); var sinal = m.tipo === "entrada" || (m.tipo === "ajuste" && m.qtd > 0) ? "p" : "m", sg = sinal === "p" ? "+" : "−";
    var det = m.tipo === "entrada" ? (m.fornecedor ? esc(m.fornecedor) : "Compra") + (m.lote ? " · lote " + esc(m.lote) : "") : m.tipo === "saida" ? esc(m.destino || "Sem destino") : "Contagem do estoque";
    return '<div class="mov"><span class="tx"><b>' + (curto ? "" : esc(it ? it.nome : "") + " · ") + esc(Almox.TIPOS[m.tipo]) + '</b><small>' + Almox.dataBr(m.data) + ' · ' + det + (m.responsavel ? " · " + esc(m.responsavel) : "") + '</small></span><span class="q ' + sinal + '">' + sg + fmt(Math.abs(m.qtd)) + ' ' + esc(it ? it.unidade : "") + '</span>' + (!curto && Almox.pode("editar") ? '<button type="button" class="x" data-delmov="' + m.id + '" aria-label="Excluir movimento">×</button>' : "") + '</div>';
  }
  function telaMovimentos() {
    var its = Almox.itens(), l = Almox.movimentos({ item: S.fItem, tipo: S.fTipo }).slice(0, 80);
    app.innerHTML = '<div class="topo2"><h1>Movimentos</h1><button type="button" class="btn primary" data-novamov>' + (Almox.pode("entrada") ? "Registrar" : "Dar baixa") + '</button></div>' +
      '<div class="filtros"><label>Tipo<select id="fy"><option value="">Todos</option>' + Object.keys(Almox.TIPOS).map(function (k) { return '<option value="' + k + '"' + (S.fTipo === k ? " selected" : "") + '>' + Almox.TIPOS[k] + '</option>'; }).join("") + '</select></label><label>Item<select id="fi"><option value="">Todos</option>' + its.map(function (i) { return '<option value="' + i.id + '"' + (S.fItem === i.id ? " selected" : "") + '>' + esc(i.nome) + '</option>'; }).join("") + '</select></label></div>' +
      (l.length ? '<section class="bloco">' + l.map(function (m) { return linhaMov(m); }).join("") + '</section>' : '<div class="vazio"><b>Nenhum movimento</b><p>' + (its.length ? "Registre entradas (compras), baixas (uso) e contagens." : "Cadastre um item primeiro.") + '</p></div>');
  }
  function formMov() {
    var f = S.form, its = Almox.itens(), tipo = f.tipo || "saida", i = Almox.item(f.item) || its[0], pos = i ? Almox.pos(i.id) : null, quem = Almox.perfil().nome || "";
    var tipos = Almox.pode("entrada") ? Object.keys(Almox.TIPOS) : ["saida"];
    var campos = tipo === "entrada" ? '<div class="dupla"><label>Quantidade<input id="m-qtd" inputmode="decimal"></label><label>Custo por unidade (R$)<input id="m-custo" inputmode="decimal" placeholder="0,00"></label></div><label>Fornecedor<input id="m-forn" maxlength="60" list="dl-forn"></label><div class="dupla"><label>Nota fiscal<input id="m-nf" maxlength="30"></label><label>Lote<input id="m-lote" maxlength="30"></label></div><label>Validade<input id="m-val" type="date"></label>' :
      tipo === "saida" ? '<label>Quantidade<input id="m-qtd" inputmode="decimal"></label><label>Para onde foi (destino)<input id="m-dest" maxlength="60" list="dl-dest" placeholder="Ex.: Adubação - Talhão 2"></label><label>Responsável<input id="m-resp" maxlength="40" value="' + esc(quem) + '"></label>' :
      '<label>Quantidade contada (real)<input id="m-cont" inputmode="decimal"></label><p class="dica" style="margin:-4px 0 10px">O app compara com o saldo do sistema' + (pos ? " (" + fmt(pos.saldo) + " " + esc(i.unidade) + ")" : "") + ' e registra a diferença.</p>';
    app.innerHTML = '<div class="bar"><button type="button" class="btn" data-cancelar>← Voltar</button></div><section class="bloco"><h1 style="margin-bottom:12px">' + (tipo === "entrada" ? "Registrar entrada" : tipo === "saida" ? "Dar baixa" : "Contagem do estoque") + '</h1><p class="erro" id="erro" role="alert"></p>' +
      '<div class="dupla"><label>Movimento<select id="m-tipo">' + tipos.map(function (k) { return '<option value="' + k + '"' + (k === tipo ? " selected" : "") + '>' + Almox.TIPOS[k] + '</option>'; }).join("") + '</select></label><label>Data<input id="m-data" type="date" value="' + Almox.hoje() + '"></label></div>' +
      '<label>Item<select id="m-item">' + its.map(function (x) { return '<option value="' + x.id + '"' + (i && x.id === i.id ? " selected" : "") + '>' + esc(x.nome) + '</option>'; }).join("") + '</select></label>' + (pos ? '<p class="sync-i">Saldo atual: <b>' + fmt(pos.saldo) + ' ' + esc(i.unidade) + '</b></p>' : "") + campos +
      '<label>Observação<textarea id="m-obs" rows="2" maxlength="200"></textarea></label><button type="button" class="btn primary block" data-salvarmov>Salvar</button></section>' +
      '<datalist id="dl-dest">' + Almox.destinos().concat(Almox.USOS).filter(function (v, k, a) { return a.indexOf(v) === k; }).map(function (d) { return '<option value="' + esc(d) + '">'; }).join("") + '</datalist><datalist id="dl-forn">' + fornecedores().map(function (d) { return '<option value="' + esc(d) + '">'; }).join("") + '</datalist>';
  }
  function fornecedores() { var s = {}; Almox.D().movimentos.forEach(function (m) { if (m.fornecedor && !m.deleted) s[m.fornecedor] = 1; }); return Object.keys(s).sort(); }
  function lerMov() { var g = function (id) { return ($(id) || {}).value; }; return { item: g("#m-item"), tipo: g("#m-tipo"), data: g("#m-data"), qtd: g("#m-qtd"), contagem: g("#m-cont"), custo_unit: g("#m-custo"), fornecedor: g("#m-forn"), nf: g("#m-nf"), lote: g("#m-lote"), validade: g("#m-val"), destino: g("#m-dest"), responsavel: g("#m-resp"), obs: g("#m-obs") }; }

  /* ---------- Alertas ---------- */
  function telaAlertas() {
    var a = Almox.alertas(), h = Almox.hoje(), c = Almox.pode("custo") ? Almox.consumo(Almox.mais(h, -30), h) : null;
    var alvo = function (it, esq, dir) { return '<button type="button" class="alvo" data-item="' + it.id + '"><span><b>' + esc(it.nome) + '</b><small>' + esq + '</small></span>' + dir + '</button>'; };
    app.innerHTML = '<div class="topo2"><h1>Alertas</h1></div>' + (!a.total ? '<div class="vazio"><b>Nada para resolver</b><p>Nenhum item abaixo do mínimo, vencido ou com saldo negativo.</p></div>' : "") +
      (a.negs.length ? '<h2 class="sec bad">Saldo negativo (conferir lançamentos)</h2>' + a.negs.map(function (x) { return alvo(x.item, "Saldo: " + fmt(x.saldo) + " " + esc(x.item.unidade), '<span class="tag neg">Conferir</span>'); }).join("") : "") +
      (a.venc.length ? '<h2 class="sec bad">Validade</h2>' + a.venc.map(function (x) { return alvo(x.item, (x.lote ? "Lote " + esc(x.lote) + " · " : "") + fmt(x.rest) + " " + esc(x.item.unidade), '<span class="tag ' + (x.vencido ? "red" : "amb") + '">' + (x.vencido ? "Vencido " : "Vence ") + Almox.dataBr(x.validade) + '</span>'); }).join("") : "") +
      (a.baixos.length ? '<h2 class="sec">Abaixo do mínimo</h2>' + a.baixos.map(function (x) { return alvo(x.item, "Tem " + fmt(x.saldo) + " · mínimo " + fmt(x.item.minimo) + " " + esc(x.item.unidade), '<span class="tag amb">Falta ' + fmt(x.falta) + '</span>'); }).join("") + '<div class="acoes" style="margin-top:8px"><a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(Almox.listaCompras()) + '">Enviar lista de compras no WhatsApp</a></div>' : "") +
      (c ? '<h2 class="sec">Consumo dos últimos 30 dias</h2><section class="bloco">' + (c.lista.length ? '<div class="lin" style="border:0;padding-top:0"><b>Total</b><b>' + rs(c.total) + '</b></div>' + c.lista.slice(0, 6).map(function (x) { return '<div class="lin"><span>' + esc(x.destino) + '</span><b>' + rs(x.v) + '</b></div>'; }).join("") : '<p class="dica">Nenhuma baixa nos últimos 30 dias.</p>') + '</section>' : "");
  }

  /* ---------- Ajustes ---------- */
  function telaAjustes() {
    var D = Almox.D(), p = Almox.perfil(), nuvem = Almox.logado(), vazio = !D.itens.length && !D.movimentos.length;
    app.innerHTML = '<div class="topo2"><h1>Ajustes</h1></div>' +
      (nuvem ? '<section class="bloco"><h2>Conta</h2><p><b>' + esc(D.sess.user.email) + '</b></p><p>Perfil: ' + esc(Almox.ROLES[p.role] || p.role) + '</p><p class="sync-i">' + esc(Almox.estado.msg || "") + (Almox.pendentes() ? " " + Almox.pendentes() + " alteração(ões) esperando envio." : "") + '</p><div class="acoes"><button type="button" class="btn primary" data-sync>Sincronizar agora</button><button type="button" class="btn leve" data-sair>Sair</button></div></section>' :
        '<section class="bloco"><h2>Dados neste aparelho</h2><p>' + (Almox.nuvemConfigurada() ? "Você está usando só neste aparelho." : "A nuvem ainda não foi configurada. Veja o README para ligar o Supabase.") + '</p>' + (Almox.nuvemConfigurada() ? '<button type="button" class="btn block" data-entrarnuvem>Entrar na nuvem</button>' : "") + '</section>') +
      (Almox.pode("item") && !nuvem ? '<section class="bloco"><h2>Propriedade</h2><label>Nome da fazenda<input id="a-nome" maxlength="50" value="' + esc(D.cfg.nome) + '"></label><button type="button" class="btn block" data-salvarnome>Salvar nome</button></section>' : "") +
      '<section class="bloco"><h2>Planilhas</h2><div class="acoes"><button type="button" class="btn" data-csv="estoque">Baixar estoque atual (CSV)</button><button type="button" class="btn" data-csv="mov">Baixar todos os movimentos (CSV)</button><button type="button" class="btn leve" data-imprimir>Imprimir ou salvar o estoque em PDF</button></div></section>' +
      (!nuvem ? '<section class="bloco"><h2>Cópia de segurança</h2><div class="acoes"><button type="button" class="btn" data-exportar>Baixar cópia dos dados</button><label class="btn" style="margin:0;cursor:pointer">Restaurar cópia<input id="a-imp" type="file" accept="application/json,.json" hidden></label>' + (vazio ? '<button type="button" class="btn leve" data-demo>Carregar exemplos</button>' : '<button type="button" class="btn leve perigo" data-limpar>Apagar tudo deste aparelho</button>') + '</div></section>' : "") +
      '<p class="dica">O custo médio e o saldo são calculados a partir dos lançamentos. Se uma compra ou baixa deixar de ser lançada, o saldo do app não bate com o galpão: use a contagem para acertar. Este app não substitui a contabilidade nem a nota fiscal.</p>';
  }

  /* ---------- ações ---------- */
  function baixar(nome, txt, tipo) { var b = new Blob([txt], { type: tipo }), u = URL.createObjectURL(b), a = document.createElement("a"); a.href = u; a.download = nome; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); }
  function abreMov(tipo, item) { if (!Almox.itens().length) return toast("Cadastre um item primeiro."); S.form = { k: "mov", tipo: tipo, item: item }; pinta(); window.scrollTo(0, 0); }

  document.addEventListener("click", function (e) {
    var el = e.target.closest("[data-tab],[data-item],[data-baixa],[data-entrada],[data-contagem],[data-novoitem],[data-editem],[data-delitem],[data-novamov],[data-delmov],[data-voltar],[data-cancelar],[data-salvaritem],[data-salvarmov],[data-demo],[data-limpar],[data-exportar],[data-csv],[data-imprimir],[data-sync],[data-sair],[data-entrar],[data-troca],[data-local],[data-entrarnuvem],[data-salvarnome]"); if (!el) return;
    var d = el.dataset, r, has = function (k) { return el.hasAttribute(k); };
    if (d.tab) return ir(d.tab);
    if (d.item) { S.iid = d.item; S.form = null; pinta(); return window.scrollTo(0, 0); }
    if (d.baixa) return abreMov("saida", d.baixa);
    if (d.entrada) return abreMov("entrada", d.entrada);
    if (d.contagem) return abreMov("ajuste", d.contagem);
    if (has("data-voltar")) { S.iid = null; return pinta(); }
    if (has("data-cancelar")) { S.form = null; return pinta(); }
    if (has("data-novoitem")) { S.form = { k: "item" }; pinta(); return window.scrollTo(0, 0); }
    if (has("data-editem")) { S.form = { k: "item", id: S.iid }; pinta(); return window.scrollTo(0, 0); }
    if (has("data-novamov")) return abreMov(Almox.pode("entrada") ? "entrada" : "saida", S.fItem);
    if (has("data-salvaritem")) {
      var di = { nome: $("#f-nome").value, categoria: $("#f-cat").value, unidade: $("#f-un").value, minimo: $("#f-min").value, local: $("#f-loc").value, obs: $("#f-obs").value };
      r = S.form.id ? Almox.itemUpd(S.form.id, di) : Almox.itemAdd(di); if (r.erro) { $("#erro").textContent = r.erro; return; }
      S.form = null; pinta(); toast("Item salvo."); return agendaSync();
    }
    if (has("data-salvarmov")) {
      var dm = lerMov(); r = Almox.movAdd(dm); if (r.erro) { $("#erro").textContent = r.erro; return; }
      var it = Almox.item(dm.item), msg = Almox.TIPOS[dm.tipo] + " registrada. Saldo: " + fmt(Almox.pos(it.id).saldo) + " " + it.unidade + ".";
      S.form = null; pinta(); toast(msg); return agendaSync();
    }
    if (has("data-delitem")) { if (confirm("Excluir este item e todos os movimentos dele?")) { Almox.itemDel(S.iid); S.iid = null; pinta(); toast("Item excluído."); agendaSync(); } return; }
    if (d.delmov) { if (confirm("Excluir este movimento? O saldo será recalculado.")) { Almox.movDel(d.delmov); pinta(); toast("Movimento excluído."); agendaSync(); } return; }
    if (has("data-demo")) { Almox.demo(); pinta(); return toast("Exemplos carregados."); }
    if (has("data-limpar")) { if (confirm("Apagar todos os dados deste aparelho? Isso não pode ser desfeito.")) { Almox.limparTudo(); pinta(); toast("Dados apagados."); } return; }
    if (has("data-exportar")) return baixar("almoxarifado-copia.json", Almox.exportar(), "application/json");
    if (d.csv) return baixar(d.csv === "mov" ? "movimentos.csv" : "estoque.csv", d.csv === "mov" ? Almox.csvMov() : Almox.csvEstoque(), "text/csv;charset=utf-8");
    if (has("data-imprimir")) { S.tab = "estoque"; S.iid = S.form = null; S.q = ""; marca("estoque"); pinta(); return window.print(); }
    if (has("data-sync")) { toast("Sincronizando..."); return Almox.sincronizar().then(function (ok) { pinta(); toast(ok ? "Sincronizado." : (Almox.estado.msg || "Não sincronizou.")); }); }
    if (has("data-sair")) { if (confirm("Sair da conta? Alterações ainda não enviadas serão perdidas neste aparelho.")) { Almox.sair(); S.iid = null; pinta(); } return; }
    if (has("data-troca")) { S.auth = S.auth === "criar" ? "entrar" : "criar"; return pinta(); }
    if (has("data-entrar")) return fazLogin();
    if (has("data-local")) { Almox.setModo("local"); S.tab = "estoque"; return pinta(); }
    if (has("data-entrarnuvem")) { Almox.setModo(""); return pinta(); }
    if (has("data-salvarnome")) { Almox.D().cfg.nome = $("#a-nome").value.trim().slice(0, 50); Almox.salvar(); pinta(); return toast("Nome salvo."); }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.id === "fy") { S.fTipo = t.value; return pinta(); }
    if (t.id === "fi") { S.fItem = t.value; return pinta(); }
    if (t.id === "m-tipo") { S.form.tipo = t.value; S.form.item = $("#m-item").value; return pinta(); }
    if (t.id === "m-item") { S.form.item = t.value; S.form.tipo = $("#m-tipo").value; return pinta(); }
    if (t.id === "a-imp" && t.files && t.files[0]) { var fr = new FileReader(); fr.onload = function () { try { Almox.importar(fr.result); pinta(); toast("Cópia restaurada."); } catch (er) { toast("Arquivo inválido."); } }; fr.readAsText(t.files[0]); }
  });
  document.addEventListener("input", function (e) { if (e.target.id === "busca") { S.q = e.target.value; $("#lista").innerHTML = listaEstoque(); } });
  document.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.target.id === "l-senha" || e.target.id === "l-email")) { e.preventDefault(); fazLogin(); } });
  window.addEventListener("online", function () { Almox.sincronizar(); });
  setInterval(function () { if (!S.form) Almox.sincronizar(); }, 60000);
  ir("estoque"); if (Almox.logado()) Almox.sincronizar();
})();
