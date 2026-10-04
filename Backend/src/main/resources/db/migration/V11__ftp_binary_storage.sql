-- Büyük binary veriler PostgreSQL yerine FTP/FTPS nesne deposunda tutulur.
-- Eski bytea kolonları geçiş tamamlanana kadar yalnız geriye dönük okuma için
-- kalır; uygulamanın migration işi dosyayı yükledikten sonra bu alanları boşaltır.

alter table cad_file_blobs
    add column storage_key varchar(700);

alter table companies
    add column logo_storage_key varchar(700);

alter table company_sponsors
    add column image_storage_key varchar(700);

alter table company_sponsors
    alter column image_data drop not null;

alter table company_sponsors
    add constraint ck_company_sponsors_binary_location
    check (image_storage_key is not null or image_data is not null);

create unique index ux_cad_file_blobs_storage_key
    on cad_file_blobs(storage_key) where storage_key is not null;

create unique index ux_companies_logo_storage_key
    on companies(logo_storage_key) where logo_storage_key is not null;

create unique index ux_company_sponsors_image_storage_key
    on company_sponsors(image_storage_key) where image_storage_key is not null;

create table remote_file_deletions (
    storage_key varchar(700) primary key,
    created_at timestamptz not null,
    next_attempt_at timestamptz not null,
    attempt_count integer not null default 0 check (attempt_count >= 0),
    last_error varchar(500)
);

create index idx_remote_file_deletions_due
    on remote_file_deletions(next_attempt_at, created_at);

alter table remote_file_deletions enable row level security;

do $$
begin
    if exists (select 1 from pg_roles where rolname = 'anon') then
        revoke all privileges on table remote_file_deletions from anon;
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
        revoke all privileges on table remote_file_deletions from authenticated;
    end if;
end $$;
