package tr.com.cadviewer.project;

import java.util.*;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.*;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;

/**
 * Projeler artık kullanıcıya değil ŞİRKETE aittir. Aynı şirkette çalışan her
 * kullanıcı şirketin tüm projelerini görür, açar ve kaydeder; başka şirketin
 * projesi hiçbir sorguda dönmez.
 *
 * Eski owner_id kısıtı kaldırıldı; owner alanı yalnızca "projeyi ilk yükleyen
 * kişi" bilgisi olarak saklanmaya devam ediyor.
 */
public interface CadProjectRepository extends JpaRepository<CadProject, UUID> {
    @EntityGraph(attributePaths = { "fileBlob", "currentRevision" })
    Optional<CadProject> findByIdAndCompany_IdAndDeletedFalse(UUID id, UUID company);

    @EntityGraph(attributePaths = { "fileBlob", "currentRevision" })
    Optional<CadProject> findFirstByCompany_IdAndDeletedFalseOrderByLastOpenedAtDesc(UUID company);

    @EntityGraph(attributePaths = { "fileBlob", "currentRevision" })
    Page<CadProject> findAllByCompany_IdAndDeletedFalse(UUID company, Pageable page);

    /**
     * Aynı CAD dosyası (aynı file_blob_id) daha önce bu şirkette aktif bir
     * proje olarak kaydedilmişse en son açılan projeyi döndürür.
     *
     * Dosya blob'u SHA-256 ile şirket bazında tekilleştirildiği için aynı
     * içeriğe sahip DWG/DXF tekrar yüklendiğinde aynı blob id'si kullanılır.
     */
    @EntityGraph(attributePaths = { "fileBlob", "currentRevision" })
    Optional<CadProject> findFirstByCompany_IdAndFileBlob_IdAndDeletedFalseOrderByLastOpenedAtDesc(
            UUID company, UUID fileBlobId);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @EntityGraph(attributePaths = { "fileBlob", "currentRevision" })
    @Query("select p from CadProject p where p.id=:id and p.company.id=:company and p.deleted=false")
    Optional<CadProject> findForUpdate(@Param("id") UUID id, @Param("company") UUID company);
}
