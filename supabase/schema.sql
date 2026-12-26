-- Almoxarifado Rural | esquema do banco (Supabase / Postgres)
-- Como usar: Supabase > SQL Editor > cole tudo > Run.
-- Cada propriedade é isolada: ninguém enxerga dados de outra propriedade (RLS).

create table if not exists public.propriedades (
  id uuid primary key default gen_random_uuid(),
  nome text not null default 'Minha propriedade',
  criado_em timestamptz not null default now()
);

create table if not exists public.perfis (
  id uuid primary key references auth.users(id) on delete cascade,
  propriedade_id uuid not null references public.propriedades(id) on delete cascade,
  nome text not null default '',
  role text not null default 'dono' check (role in ('dono','gerente','campo')),
  criado_em timestamptz not null default now()
);

create table if not exists public.itens (
  id uuid primary key,
  propriedade_id uuid not null references public.propriedades(id) on delete cascade,
  nome text not null,
  categoria text not null default 'Outros',
  unidade text not null default 'un',
  minimo numeric(14,3) not null default 0,
  local text not null default '',
  obs text not null default '',
  deleted boolean not null default false,
  updated_at timestamptz not null default now()
);

-- Movimento de estoque. Entrada e saída têm quantidade positiva; contagem (ajuste) guarda a diferença (pode ser negativa).
create table if not exists public.movimentos (
  id uuid primary key,
  propriedade_id uuid not null references public.propriedades(id) on delete cascade,
  item_id uuid not null,
  tipo text not null check (tipo in ('entrada','saida','ajuste')),
  data date not null,
  qtd numeric(14,3) not null,
  custo_unit numeric(14,2) not null default 0,
  fornecedor text not null default '',
  nf text not null default '',
  lote text not null default '',
  validade date,
  destino text not null default '',
  responsavel text not null default '',
  obs text not null default '',
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  check ((tipo = 'ajuste' and qtd <> 0) or (tipo <> 'ajuste' and qtd > 0))
);

create index if not exists itens_sync on public.itens (propriedade_id, updated_at);
create index if not exists movimentos_sync on public.movimentos (propriedade_id, updated_at);
create index if not exists movimentos_item on public.movimentos (item_id, data);

-- Funções auxiliares (security definer evita recursão nas políticas)
create or replace function public.minha_propriedade() returns uuid
language sql stable security definer set search_path = public as
$$ select propriedade_id from public.perfis where id = auth.uid() $$;

create or replace function public.meu_role() returns text
language sql stable security definer set search_path = public as
$$ select role from public.perfis where id = auth.uid() $$;

-- updated_at sempre vem do servidor (resolve relógio errado no celular)
create or replace function public.carimbo() returns trigger language plpgsql as
$$ begin new.updated_at = now(); return new; end $$;

drop trigger if exists itens_carimbo on public.itens;
create trigger itens_carimbo before insert or update on public.itens for each row execute function public.carimbo();
drop trigger if exists movimentos_carimbo on public.movimentos;
create trigger movimentos_carimbo before insert or update on public.movimentos for each row execute function public.carimbo();

-- Novo usuário: cria a propriedade dele (dono) ou entra numa existente se foi convidado.
-- Convite: ao criar o usuário no painel, preencha "User Metadata" com
--   {"propriedade_id":"<uuid>","role":"campo","nome":"João"}
create or replace function public.novo_usuario() returns trigger
language plpgsql security definer set search_path = public as
$$
declare pid uuid; r text; n text;
begin
  n := coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1));
  if (new.raw_user_meta_data->>'propriedade_id') is not null then
    pid := (new.raw_user_meta_data->>'propriedade_id')::uuid;
    r := coalesce(new.raw_user_meta_data->>'role','campo');
    if r not in ('gerente','campo') then r := 'campo'; end if;   -- convite nunca cria dono
    if not exists (select 1 from public.propriedades where id = pid) then
      raise exception 'propriedade do convite não existe';
    end if;
  else
    insert into public.propriedades (nome) values ('Propriedade de ' || n) returning id into pid;
    r := 'dono';
  end if;
  insert into public.perfis (id, propriedade_id, nome, role) values (new.id, pid, n, r);
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users for each row execute function public.novo_usuario();

-- RLS
alter table public.propriedades enable row level security;
alter table public.perfis enable row level security;
alter table public.itens enable row level security;
alter table public.movimentos enable row level security;

drop policy if exists prop_ler on public.propriedades;
create policy prop_ler on public.propriedades for select using (id = public.minha_propriedade());
drop policy if exists prop_editar on public.propriedades;
create policy prop_editar on public.propriedades for update using (id = public.minha_propriedade() and public.meu_role() = 'dono');

drop policy if exists perfis_ler on public.perfis;
create policy perfis_ler on public.perfis for select using (propriedade_id = public.minha_propriedade());

drop policy if exists itens_ler on public.itens;
create policy itens_ler on public.itens for select using (propriedade_id = public.minha_propriedade());
drop policy if exists itens_inserir on public.itens;
create policy itens_inserir on public.itens for insert with check (propriedade_id = public.minha_propriedade() and public.meu_role() in ('dono','gerente'));
drop policy if exists itens_editar on public.itens;
create policy itens_editar on public.itens for update using (propriedade_id = public.minha_propriedade() and public.meu_role() in ('dono','gerente'))
  with check (propriedade_id = public.minha_propriedade());

drop policy if exists mov_ler on public.movimentos;
create policy mov_ler on public.movimentos for select using (propriedade_id = public.minha_propriedade());
-- Dono e gerente lançam tudo. O perfil campo só dá baixa (saída).
drop policy if exists mov_inserir on public.movimentos;
create policy mov_inserir on public.movimentos for insert with check (
  propriedade_id = public.minha_propriedade()
  and (public.meu_role() in ('dono','gerente') or (public.meu_role() = 'campo' and tipo = 'saida')));
drop policy if exists mov_editar on public.movimentos;
create policy mov_editar on public.movimentos for update using (propriedade_id = public.minha_propriedade() and public.meu_role() in ('dono','gerente'))
  with check (propriedade_id = public.minha_propriedade());

-- Nunca apagamos de verdade: a exclusão é "deleted = true", para sincronizar com os aparelhos.
-- Sem política de DELETE = ninguém consegue apagar linhas pela API.
