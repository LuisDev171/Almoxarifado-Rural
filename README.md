# Almoxarifado Rural

Controle de estoque da fazenda: sementes, adubo, defensivos, diesel, peças e ração. Mostra o saldo de cada item, avisa quando está abaixo do mínimo ou perto de vencer, calcula o custo médio e o valor em estoque, e sincroniza entre aparelhos. Funciona sem internet.

![Estoque](prints/1-estoque.jpg)

## O que faz
- **Itens** com categoria, unidade, estoque mínimo e local de armazenagem.
- **Entradas** (compras) com custo por unidade, fornecedor, nota fiscal, lote e validade.
- **Baixas** (uso) com destino e responsável, por exemplo "Adubação - Talhão 2". Pelo botão **Baixa** na própria lista, em dois toques.
- **Contagem do estoque:** o usuário digita o que contou no galpão e o app registra a diferença.
- **Custo médio ponderado** e valor em estoque por item e no total.
- **Validade:** a baixa consome primeiro o lote que vence antes (FEFO). O app avisa lotes vencidos e que vencem em até 30 dias.
- **Alertas:** abaixo do mínimo, vencimentos e saldo negativo. Gera a lista de compras pronta para enviar no WhatsApp.
- **Consumo dos últimos 30 dias** por destino, com o valor.
- **Perfis:** `dono` e `gerente` fazem tudo e veem valores. `campo` só dá baixa e não vê custos.
- **Planilhas CSV** do estoque e dos movimentos, e impressão em PDF.
- **Offline primeiro**, com sincronização por Supabase (opcional).

## Como o saldo é calculado
O saldo e o custo não ficam gravados: são recalculados a partir dos movimentos, em ordem de data (entradas antes de saídas no mesmo dia). Por isso, excluir um movimento errado refaz tudo certo. Custo médio ponderado: cada entrada recalcula a média, e cada saída é valorizada pela média do momento.

## Usar só neste aparelho
Abra `index.html` por um servidor estático (por exemplo `python3 -m http.server`) ou publique no GitHub Pages. Sem configurar a nuvem, o app roda no modo local e guarda os dados no navegador.

## Ligar a nuvem (Supabase)
1. Crie um projeto gratuito em supabase.com.
2. Em **SQL Editor**, cole `supabase/schema.sql` e execute.
3. Em **Authentication > Providers > Email**, desligue o cadastro aberto se quiser que só o dono convide pessoas.
4. Em **Project Settings > API**, copie a *Project URL* e a chave *anon* para `js/config.js`:
   ```js
   window.AGRO_CONFIG = { url: "https://SEU-PROJETO.supabase.co", anon: "SUA_CHAVE_ANON" };
   ```
5. No app, **Primeira vez? Criar conta**. A primeira conta vira **dono**.
6. Para convidar um funcionário, crie o usuário em **Authentication > Users** com este *user metadata*:
   ```json
   { "propriedade_id": "ID-DA-PROPRIEDADE", "role": "campo", "nome": "Marcos" }
   ```
   O convidado nunca vira dono. O ID da propriedade está na tabela `propriedades`.

A chave `anon` pode ficar no código. A proteção é feita pelas regras de linha (RLS) do `schema.sql`: cada propriedade só vê os próprios dados, e o perfil campo só consegue inserir saídas.

## Sincronização
Cada registro tem um `id` único, então vários celulares não geram códigos repetidos. Alterações vão para uma fila e são enviadas em lotes, e depois o app baixa o que mudou. Se duas pessoas editarem o mesmo registro, vale a última edição que chegar ao servidor. Exclusões são lógicas (`deleted = true`) para sincronizar também.

Como o saldo é calculado a partir de todos os movimentos, **dois aparelhos que dão baixa offline no mesmo item podem, juntos, passar do saldo**. Quando isso acontece, o item aparece em **Alertas > Saldo negativo** para o gestor conferir e acertar com uma contagem.

## Testes
`tests/test_almox.py` roda 32 verificações no Chromium (Playwright): cálculo de custo médio, baixa acima do saldo, estoque mínimo, validade, contagem, CSV, XSS, login, perfis, offline, sessão expirada e bloqueio no servidor para perfil campo. A parte de nuvem usa `tests/mock_supabase.py`, que imita o Supabase com as mesmas regras.

```
pip install playwright && playwright install chromium
python3 tests/test_almox.py
```

O `schema.sql` e as regras por perfil também foram testados em um Postgres 16 local.

## Limites (leia antes de usar)
- **Não foi testado em um Supabase de verdade.** Os testes usaram servidor simulado e Postgres local. Na primeira configuração, confira login, uma baixa e a sincronização com dois aparelhos.
- **O perfil campo não vê custos na tela, mas o servidor ainda entrega o custo por unidade** a quem pedir direto na API. Esconder de verdade exige separar o custo em outra tabela.
- O saldo do app só é tão certo quanto os lançamentos. Compra ou baixa não lançada faz o saldo divergir do galpão. A contagem existe para corrigir isso.
- Última edição vence em conflito de edição; não há fusão campo a campo.
- O app não emite nota nem substitui a contabilidade. Para defensivos, o receituário agronômico e o controle exigido por lei continuam sendo responsabilidade da fazenda.

## Estrutura
```
index.html  css/  js/ (config.js, data.js, app.js)  sw.js  manifest.webmanifest  icons/
supabase/schema.sql   tests/   prints/
```
