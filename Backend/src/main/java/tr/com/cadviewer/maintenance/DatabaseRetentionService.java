package tr.com.cadviewer.maintenance;

import java.sql.Timestamp;
import java.time.Instant;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import tr.com.cadviewer.config.RetentionProperties;

/**
 * Oturum, paylaşım ve silinmiş proje artıklarının veritabanında sınırsız
 * büyümesini engeller. İş yalnızca geçmiş/erişilemez verileri temizler.
 */
@Service
public class DatabaseRetentionService {
    private static final Logger log = LoggerFactory.getLogger(DatabaseRetentionService.class);

    private final JdbcTemplate jdbc;
    private final RetentionProperties retention;

    public DatabaseRetentionService(JdbcTemplate jdbc, RetentionProperties retention) {
        this.jdbc = jdbc;
        this.retention = retention;
    }

    @Scheduled(cron = "${app.retention.cron:0 17 3 * * *}", zone = "UTC")
    @Transactional
    public void purgeExpiredData() {
        if (!retention.enabled()) return;

        Instant now = Instant.now();
        Timestamp sessionCutoff = Timestamp.from(now.minus(retention.sessionGrace()));
        Timestamp shareCutoff = Timestamp.from(now.minus(retention.shareGrace()));
        Timestamp projectCutoff = Timestamp.from(now.minus(retention.deletedProjectGrace()));
        Timestamp catalogCutoff = Timestamp.from(now.minus(retention.inactiveCatalogGrace()));
        Timestamp auditCutoff = Timestamp.from(now.minus(retention.auditLogRetention()));

        int sessions = jdbc.update("""
                delete from refresh_tokens
                where expires_at < ?
                   or (revoked_at is not null and revoked_at < ?)
                """, sessionCutoff, sessionCutoff);

        int shares = jdbc.update("""
                delete from project_shares
                where (expires_at is not null and expires_at < ?)
                   or (revoked_at is not null and revoked_at < ?)
                """, shareCutoff, shareCutoff);

        jdbc.update("""
                update offers
                   set source_project_id = null,
                       source_revision_number = null,
                       updated_at = current_timestamp
                 where source_project_id in (
                       select id from cad_projects
                        where deleted = true and updated_at < ?
                 )
                """, projectCutoff);

        jdbc.update("""
                update cad_projects
                   set current_revision_id = null
                 where deleted = true and updated_at < ?
                """, projectCutoff);

        int projects = jdbc.update("""
                delete from cad_projects
                 where deleted = true and updated_at < ?
                """, projectCutoff);

        jdbc.update("""
                insert into remote_file_deletions(storage_key, created_at, next_attempt_at, attempt_count)
                select blob.storage_key, current_timestamp, current_timestamp, 0
                  from cad_file_blobs blob
                 where blob.storage_key is not null
                   and not exists (
                       select 1 from cad_projects project
                        where project.file_blob_id = blob.id
                   )
                on conflict (storage_key) do nothing
                """);

        int blobs = jdbc.update("""
                delete from cad_file_blobs blob
                 where not exists (
                       select 1 from cad_projects project
                        where project.file_blob_id = blob.id
                 )
                """);

        jdbc.update("""
                insert into remote_file_deletions(storage_key, created_at, next_attempt_at, attempt_count)
                select sponsor.image_storage_key, current_timestamp, current_timestamp, 0
                  from company_sponsors sponsor
                 where sponsor.image_storage_key is not null
                   and sponsor.active = false
                   and sponsor.updated_at < ?
                   and not exists (
                       select 1 from offer_sponsors link
                        where link.sponsor_id = sponsor.id
                   )
                on conflict (storage_key) do nothing
                """, catalogCutoff);

        int sponsors = jdbc.update("""
                delete from company_sponsors sponsor
                 where sponsor.active = false
                   and sponsor.updated_at < ?
                   and not exists (
                       select 1 from offer_sponsors link
                        where link.sponsor_id = sponsor.id
                   )
                """, catalogCutoff);

        int catalog = jdbc.update("""
                delete from material_catalog
                 where active = false and updated_at < ?
                """, catalogCutoff);

        int audits = jdbc.update("delete from audit_logs where created_at < ?", auditCutoff);

        if (sessions + shares + projects + blobs + sponsors + catalog + audits > 0) {
            log.info("Veri saklama temizliği tamamlandı: sessions={}, shares={}, projects={}, blobs={}, sponsors={}, catalog={}, audits={}",
                    sessions, shares, projects, blobs, sponsors, catalog, audits);
        }
    }
}
