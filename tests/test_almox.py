import subprocess, time, json, sys, os, urllib.request
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB, API = 8940, 8941
procs = [subprocess.Popen([sys.executable, "-m", "http.server", str(WEB), "--bind", "127.0.0.1"], cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL),
         subprocess.Popen([sys.executable, os.path.join(ROOT, "tests/mock_supabase.py"), str(API)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)]
time.sleep(1.2)
URL = f"http://127.0.0.1:{WEB}/index.html"
errs, falhas = [], []
def ok(c, m):
    print(("OK   " if c else "FALHA ") + m)
    if not c: falhas.append(m)
def api(p): return json.load(urllib.request.urlopen(f"http://127.0.0.1:{API}{p}"))
def abrir(ctx):
    pg = ctx.new_page(); pg.set_default_timeout(6000); pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" and "Failed to load resource" not in m.text else None)
    pg.on("dialog", lambda d: d.accept()); pg.goto(URL); pg.wait_for_selector("#app *"); return pg
def cfg(ctx): ctx.route("**/js/config.js", lambda r: r.fulfill(content_type="application/javascript", body='window.AGRO_CONFIG={url:"http://127.0.0.1:%d",anon:"anon-key"};' % API))
def txt(pg): return pg.inner_text("#app")
def novo_item(pg, nome, un="kg", minimo="", cat=None):
    pg.click("[data-novoitem]"); pg.fill("#f-nome", nome); pg.select_option("#f-un", un); pg.fill("#f-min", minimo)
    if cat: pg.select_option("#f-cat", cat)
    pg.click("[data-salvaritem]")
def mov(pg, item, tipo, **k):
    pg.click("#abas [data-tab=movimentos]"); pg.click("[data-novamov]"); pg.select_option("#m-item", label=item); pg.select_option("#m-tipo", tipo)
    for f, v in k.items(): pg.fill("#m-" + f, v)
    pg.click("[data-salvarmov]")
def sync_ok(pg): pg.wait_for_function("document.querySelector('#sync').textContent==='Sincronizado'", timeout=8000)

with sync_playwright() as p:
    b = p.chromium.launch()
    # ===== A) LOCAL =====
    ctx = b.new_context(viewport={"width": 390, "height": 844}); pg = abrir(ctx)
    ok("Cadastre o primeiro item" in txt(pg) and pg.is_hidden("#sync"), "local: tela vazia e sem chip de sincronização")
    pg.click("[data-novoitem]"); pg.click("[data-salvaritem]"); ok("Digite o nome" in pg.inner_text("#erro"), "item sem nome é barrado")
    pg.fill("#f-nome", "Ureia"); pg.fill("#f-min", "100"); pg.click("[data-salvaritem]"); ok("Ureia" in txt(pg), "item salvo")
    pg.click("[data-novoitem]"); pg.fill("#f-nome", "ureia"); pg.click("[data-salvaritem]"); ok("Já existe" in pg.inner_text("#erro"), "nome repetido é barrado"); pg.click("[data-cancelar]")
    novo_item(pg, '<img src=x onerror="window.__xss=1">'); ok(pg.evaluate("window.__xss") is None and "<img" in txt(pg), "XSS escapado no nome do item")
    # baixa sem saldo
    pg.click("[data-baixa] >> nth=1"); pg.fill("#m-qtd", "5"); pg.click("[data-salvarmov]"); ok("Saldo insuficiente" in pg.inner_text("#erro"), "baixa maior que o saldo é barrada")
    pg.click("[data-cancelar]")
    # entradas com custos diferentes -> custo médio
    mov(pg, "Ureia", "entrada", qtd="100", custo="2,00", forn="Agro Sul"); mov(pg, "Ureia", "entrada", qtd="100", custo="3,00", lote="L2", val="2027-01-10")
    pg.click("#abas [data-tab=estoque]"); pg.click("[data-item] >> nth=1"); t = txt(pg)
    ok("200" in t and "R$ 2,50" in t and "R$ 500,00" in t, "custo médio ponderado: 100×2 + 100×3 → R$ 2,50 e R$ 500,00")
    ok("Lote L2" in t and "Vence 10/01/2027" in t, "lote com validade aparece")
    # baixa
    pg.click("[data-baixa]"); pg.fill("#m-qtd", "50"); pg.fill("#m-dest", "Adubação - Talhão 2"); pg.click("[data-salvarmov]")
    ok("Saldo: 150" in pg.inner_text("#toast"), "baixa de 50 deixa saldo 150")
    ok("R$ 375,00" in txt(pg), "valor em estoque cai para 150 × 2,50 = R$ 375,00")
    # abaixo do mínimo
    pg.click("[data-baixa]"); pg.fill("#m-qtd", "100"); pg.fill("#m-dest", "Teste"); pg.click("[data-salvarmov]")
    pg.click("#abas [data-tab=alertas]"); t = txt(pg); ok("Abaixo do mínimo" in t and "Falta 50" in t, "alerta de estoque mínimo com a falta calculada")
    ok(pg.query_selector("a[href^='https://wa.me/?text=']") is not None and "Ureia" in __import__("urllib.parse").parse.unquote(pg.get_attribute("a[href^='https://wa.me/?text=']", "href")), "lista de compras pronta para o WhatsApp")
    # contagem
    pg.click("#abas [data-tab=estoque]"); pg.click("[data-item] >> nth=1"); pg.click("[data-contagem]"); pg.fill("#m-cont", "40"); pg.click("[data-salvarmov]")
    ok("40" in txt(pg) and "Contagem" in txt(pg), "contagem ajusta o saldo para 40")
    # movimentos filtro + exclusão
    pg.click("#abas [data-tab=movimentos]"); pg.select_option("#fy", "saida"); n = pg.locator(".mov").count(); ok(n == 2, f"filtro por tipo mostra só as 2 saídas ({n})")
    pg.select_option("#fy", ""); pg.click("[data-delmov] >> nth=0"); ok(pg.locator(".mov").count() == 4, "excluir movimento (contagem) recalcula")
    # CSV
    with pg.expect_download() as d: pg.click("#abas [data-tab=ajustes]"); pg.click("[data-csv=estoque]")
    csv = open(d.value.path(), encoding="utf-8-sig").read(); ok(csv.startswith('"Item"') and "Ureia" in csv and ";" in csv, "CSV do estoque")
    pg.reload(); pg.wait_for_selector("#app *"); ok("Ureia" in txt(pg), "dados persistem após recarregar")
    # demo
    pg.click("#abas [data-tab=ajustes]"); pg.click("[data-limpar]"); pg.click("[data-demo]"); pg.click("#abas [data-tab=alertas]"); t = txt(pg)
    ok("Vencido" in t and "Abaixo do mínimo" in t and "Consumo dos últimos 30 dias" in t, "exemplos: alertas de validade, mínimo e consumo")
    ctx.close()

    # ===== B) NUVEM =====
    api("/__reset")
    cd = b.new_context(viewport={"width": 390, "height": 844}); cfg(cd); d = abrir(cd)
    ok("Entrar" in txt(d) and d.is_hidden("#abas"), "nuvem: pede login")
    d.fill("#l-email", "dono@fazenda.com"); d.fill("#l-senha", "senha123"); d.click("[data-entrar]"); d.wait_for_selector("#abas:visible")
    novo_item(d, "Diesel", "L", "100"); novo_item(d, "Semente", "kg", "50")
    mov(d, "Diesel", "entrada", qtd="500", custo="6,2"); mov(d, "Semente", "entrada", qtd="200", custo="8")
    sync_ok(d); dump = api("/__dump")["db"]; ok(len(dump["itens"]) == 2 and len(dump["movimentos"]) == 2, "dono: itens e movimentos no servidor")
    cc = b.new_context(viewport={"width": 390, "height": 844}); cfg(cc); c = abrir(cc)
    c.fill("#l-email", "campo@fazenda.com"); c.fill("#l-senha", "senha123"); c.click("[data-entrar]"); c.wait_for_selector("#abas:visible"); sync_ok(c)
    ok("Diesel" in txt(c) and "500" in txt(c), "campo: baixou itens e saldo")
    ok(c.query_selector("[data-novoitem]") is None and "valores só para a gestão" in txt(c), "campo: sem 'Novo item' e sem valores")
    c.click("[data-item] >> nth=0"); ok("custo médio" not in txt(c) and c.query_selector("[data-entrada]") is None and c.query_selector("[data-editem]") is None, "campo: item sem custo, sem entrada, sem editar")
    c.click("[data-voltar]"); c.click("#abas [data-tab=movimentos]"); c.click("[data-novamov]"); ok(c.locator("#m-tipo option").count() == 1, "campo: só pode dar baixa")
    c.click("[data-cancelar]")
    cc.set_offline(True); mov(c, "Diesel", "saida", qtd="120", dest="Máquinas")
    c.wait_for_timeout(1200); ok("a enviar" in c.inner_text("#sync") or "Sem internet" in c.inner_text("#sync"), "campo offline: baixa fica na fila")
    cc.set_offline(False); c.click("#sync"); sync_ok(c)
    ok(any(m["tipo"] == "saida" and m["qtd"] == 120 for m in api("/__dump")["db"]["movimentos"].values()), "baixa do campo chegou ao servidor")
    d.click("#abas [data-tab=ajustes]"); d.click("[data-sync]"); sync_ok(d); d.click("#abas [data-tab=estoque]"); d.click("[data-item] >> nth=0"); ok("380" in txt(d) and "R$ 2.356,00" in txt(d), "dono vê saldo 380 e valor R$ 2.356,00 após a baixa do campo")
    # duas baixas simultâneas passando do saldo -> negativo sinalizado
    cc.set_offline(True); mov(c, "Semente", "saida", qtd="150", dest="Plantio"); cc.set_offline(False)
    mov(d, "Semente", "saida", qtd="150", dest="Plantio B"); sync_ok(d)
    c.click("#sync"); sync_ok(c); d.click("#abas [data-tab=ajustes]"); d.click("[data-sync]"); sync_ok(d)
    d.click("#abas [data-tab=alertas]"); ok("Saldo negativo" in txt(d), "duas baixas offline que passam do saldo: alerta de saldo negativo para conferir")
    api("/__expire?email=campo@fazenda.com"); mov(c, "Diesel", "saida", qtd="10", dest="X"); c.click("#sync"); sync_ok(c)
    ok(any(m["qtd"] == 10 and m["tipo"] == "saida" for m in api("/__dump")["db"]["movimentos"].values()), "token expirado: renovou e enviou")
    c.evaluate("(()=>{var D=Almox.D();var id='bbbbbbbb-0000-0000-0000-000000000009';D.movimentos.push({id:id,propriedade_id:D.sess.perfil.propriedade_id,item_id:D.itens[0].id,tipo:'entrada',data:'2026-12-01',qtd:999,custo_unit:1,fornecedor:'',nf:'',lote:'',validade:'',destino:'',responsavel:'',obs:'',deleted:false,updated_at:''});D.outbox.push({t:'movimentos',id:id});Almox.salvar()})()")
    c.click("#sync"); c.wait_for_function("document.querySelector('#sync').textContent.indexOf('Erro')===0", timeout=8000)
    ok(not any(m["qtd"] == 999 for m in api("/__dump")["db"]["movimentos"].values()), "servidor nega entrada feita por perfil campo")
    d.click("#abas [data-tab=ajustes]"); d.click("[data-sair]"); ok("Entrar" in txt(d), "sair volta para o login")
    d.click("[data-local]"); ok("Cadastre o primeiro item" in txt(d), "modo local a partir do login")
    b.close()
for pr in procs: pr.terminate()
print("\nERROS JS:", errs); print("FALHAS:", falhas)
