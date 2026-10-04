-- CAD Viewer - tek parça temel şema (baseline).
--
-- Önceki migration geçmişi tamamen kaldırıldı. Bu dosya şemanın tek kaynağıdır.
-- Mevcut bir veritabanına uygulamadan önce scripts/reset-database.sql çalıştırın;
-- aksi hâlde Flyway "schema is not empty" hatası verir.
--
-- Bu sürümdeki davranış değişikliği: cad_projects artık kullanıcı değil ŞİRKET
-- kapsamlıdır. owner_id yalnızca "ilk yükleyen" bilgisidir, yetki kontrolünde
-- kullanılmaz; bu yüzden indeks de owner_id içermez.

create table companies (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    name varchar(180) not null,
    address varchar(500) not null default '',
    phone varchar(40) not null default '',
    email varchar(180) not null default '',
    tax_office varchar(120) not null default '',
    tax_number varchar(40) not null default '',
    logo_url varchar(500),
    logo_data bytea,
    logo_content_type varchar(80),
    active boolean not null default true,
    system_company boolean not null default false
);

create unique index ux_companies_normalized_name
    on companies (lower(regexp_replace(btrim(name), '\s+', ' ', 'g')))
    where system_company = false;
create unique index ux_single_system_company
    on companies ((system_company)) where system_company = true;

create table user_accounts (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    company_id uuid not null references companies(id),
    email_normalized varchar(180) not null unique,
    full_name varchar(160) not null,
    password_hash varchar(255) not null,
    role varchar(32) not null check (role in ('SUPERUSER', 'COMPANY_ADMIN', 'USER')),
    enabled boolean not null default true,
    failed_login_attempts integer not null default 0,
    locked_until timestamptz,
    last_login_at timestamptz,
    phone varchar(40) not null default '',
    -- Geçici şifre atandığında true olur, kullanıcı kendi şifresini
    -- belirlediğinde false'a döner.
    must_change_password boolean not null default false,
    deleted boolean not null default false,
    deleted_at timestamptz
);

create index idx_users_company on user_accounts(company_id);
create index idx_users_company_lifecycle
    on user_accounts(company_id, deleted, enabled, role);
create unique index ux_single_superuser
    on user_accounts ((role)) where role = 'SUPERUSER';

create table refresh_tokens (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    user_id uuid not null references user_accounts(id) on delete cascade,
    token_hash varchar(64) not null unique,
    family_id uuid not null,
    expires_at timestamptz not null,
    revoked_at timestamptz,
    replaced_by_token_id uuid,
    created_ip varchar(64) not null,
    user_agent varchar(300) not null
);

create index idx_refresh_family on refresh_tokens(family_id);
create index idx_refresh_expiry on refresh_tokens(expires_at);

create table audit_logs (
    id uuid primary key,
    company_id uuid,
    user_id uuid,
    event_type varchar(80) not null,
    success boolean not null,
    ip_address varchar(64) not null,
    details varchar(1000) not null,
    created_at timestamptz not null
);

create index idx_audit_company_time on audit_logs(company_id, created_at desc);

create table cad_file_blobs (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    company_id uuid not null references companies(id),
    original_filename varchar(255) not null,
    format varchar(8) not null check (format in ('DWG', 'DXF')),
    content_type varchar(120) not null,
    file_size bigint not null check (file_size >= 0),
    sha256 varchar(64) not null,
    chunk_count integer not null default 0 check (chunk_count >= 0),
    unique(company_id, sha256)
);

create table cad_file_chunks (
    blob_id uuid not null references cad_file_blobs(id) on delete cascade,
    chunk_index integer not null check (chunk_index >= 0),
    data bytea not null,
    primary key(blob_id, chunk_index)
);

create table cad_projects (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    company_id uuid not null references companies(id),
    owner_id uuid not null references user_accounts(id),
    file_blob_id uuid not null references cad_file_blobs(id),
    current_revision_id uuid,
    name varchar(180) not null,
    last_opened_at timestamptz not null,
    deleted boolean not null default false
);

-- Şirket kapsamlı listeleme indeksi (owner_id bilerek dışarıda bırakıldı).
create index idx_projects_company_time
    on cad_projects(company_id, deleted, last_opened_at desc);

create table cad_project_revisions (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    project_id uuid not null references cad_projects(id) on delete cascade,
    created_by uuid not null references user_accounts(id),
    revision_number bigint not null check (revision_number > 0),
    schema_version integer not null check (schema_version between 1 and 10),
    zoom double precision not null check (zoom between .05 and 2000),
    pan_x double precision not null,
    pan_y double precision not null,
    active_tool varchar(24) not null,
    layer_visibility jsonb not null,
    material_panel_width integer not null check (material_panel_width between 320 and 1200),
    layers_collapsed boolean not null default false,
    state_checksum varchar(64) not null,
    unique(project_id, revision_number)
);

alter table cad_projects add constraint fk_project_revision
    foreign key(current_revision_id) references cad_project_revisions(id);

create table measurements (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    revision_id uuid not null references cad_project_revisions(id) on delete cascade,
    client_id varchar(100) not null,
    kind varchar(16) not null check (kind in ('DISTANCE', 'AREA', 'ANGLE')),
    name varchar(80) not null,
    value varchar(160) not null,
    secondary_value varchar(160),
    points jsonb not null,
    measured_at timestamptz not null,
    unique(revision_id, client_id)
);

create index idx_measurement_revision_time on measurements(revision_id, measured_at);

create table material_estimates (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    revision_id uuid not null unique references cad_project_revisions(id) on delete cascade,
    subject varchar(200) not null,
    related varchar(200) not null,
    address varchar(500) not null,
    estimate_date date not null,
    section_title varchar(300) not null,
    note varchar(2000) not null,
    vat_rate numeric(5,2) not null check (vat_rate between 0 and 100)
);

create table material_items (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    estimate_id uuid not null references material_estimates(id) on delete cascade,
    client_id varchar(100) not null,
    item_order integer not null check (item_order > 0),
    selected boolean not null default false,
    description varchar(500) not null,
    unit varchar(30) not null,
    quantity numeric(18,4) not null check (quantity >= 0),
    brand varchar(160) not null,
    material_unit_price numeric(18,4) not null check (material_unit_price >= 0),
    labor_unit_price numeric(18,4) not null check (labor_unit_price >= 0),
    unique(estimate_id, client_id)
);

create index idx_material_order on material_items(estimate_id, item_order);

create table project_shares (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    project_id uuid not null references cad_projects(id) on delete cascade,
    created_by uuid not null references user_accounts(id),
    token_hash varchar(64) not null unique,
    expires_at timestamptz,
    revoked_at timestamptz
);

create index idx_project_shares_project on project_shares(project_id, revoked_at);
create index idx_project_shares_expiry
    on project_shares(expires_at) where revoked_at is null;

create table company_sponsors (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    company_id uuid not null references companies(id),
    display_name varchar(160) not null,
    original_filename varchar(255) not null,
    image_data bytea not null,
    content_type varchar(80) not null check (content_type = 'image/png'),
    sort_order integer not null check (sort_order >= 0),
    active boolean not null default true
);

create index idx_company_sponsors_order
    on company_sponsors(company_id, active, sort_order);

create table material_catalog (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    name varchar(300) not null,
    normalized_name varchar(300) not null unique,
    default_unit varchar(30) not null default 'ADET',
    usage_count bigint not null default 0 check (usage_count >= 0),
    created_by uuid not null references user_accounts(id),
    created_by_company uuid not null references companies(id),
    active boolean not null default true
);

create index idx_material_catalog_search
    on material_catalog(normalized_name, active, usage_count desc);

create table offers (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    company_id uuid not null references companies(id),
    created_by uuid not null references user_accounts(id),
    source_project_id uuid references cad_projects(id),
    source_revision_number bigint,
    offer_number varchar(48) not null,
    subject varchar(200) not null,
    related varchar(200) not null,
    address varchar(500) not null,
    offer_date date not null,
    section_title varchar(300) not null,
    note varchar(2000) not null,
    vat_rate numeric(5,2) not null check (vat_rate between 0 and 100),
    unique(company_id, offer_number)
);

create index idx_offers_company_time on offers(company_id, updated_at desc);
create index idx_offers_project
    on offers(source_project_id) where source_project_id is not null;

create table offer_items (
    id uuid primary key,
    version bigint not null default 0,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    offer_id uuid not null references offers(id) on delete cascade,
    client_id varchar(100) not null,
    item_order integer not null check (item_order > 0),
    selected boolean not null default true,
    description varchar(500) not null,
    unit varchar(30) not null,
    quantity numeric(18,4) not null check (quantity >= 0),
    brand varchar(160) not null,
    material_unit_price numeric(18,4) not null check (material_unit_price >= 0),
    labor_unit_price numeric(18,4) not null check (labor_unit_price >= 0),
    unique(offer_id, client_id)
);

create index idx_offer_items_order on offer_items(offer_id, item_order);

create table offer_sponsors (
    offer_id uuid not null references offers(id) on delete cascade,
    sponsor_id uuid not null references company_sponsors(id),
    sort_order integer not null check (sort_order >= 0),
    primary key (offer_id, sponsor_id)
);

create index idx_offer_sponsors_order on offer_sponsors(offer_id, sort_order);

do $$
declare
    application_table text;
begin
    foreach application_table in array array[
        'companies', 'user_accounts', 'refresh_tokens', 'audit_logs',
        'cad_file_blobs', 'cad_file_chunks', 'cad_projects', 'cad_project_revisions',
        'measurements', 'material_estimates', 'material_items', 'project_shares',
        'company_sponsors', 'material_catalog', 'offers', 'offer_items', 'offer_sponsors'
    ] loop
        execute format('alter table public.%I enable row level security', application_table);
    end loop;

    if exists (select 1 from pg_roles where rolname = 'anon') then
        execute 'revoke all privileges on all tables in schema public from anon';
        execute 'revoke all privileges on all sequences in schema public from anon';
        execute 'alter default privileges in schema public revoke all on tables from anon';
        execute 'alter default privileges in schema public revoke all on sequences from anon';
    end if;

    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        execute 'revoke all privileges on all tables in schema public from authenticated';
        execute 'revoke all privileges on all sequences in schema public from authenticated';
        execute 'alter default privileges in schema public revoke all on tables from authenticated';
        execute 'alter default privileges in schema public revoke all on sequences from authenticated';
    end if;
end $$;
