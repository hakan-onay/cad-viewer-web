package tr.com.cadviewer.project;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import tr.com.cadviewer.project.dto.PageResponse;
import tr.com.cadviewer.project.dto.ProjectOpenResponse;
import tr.com.cadviewer.project.dto.ProjectSaveResponse;
import tr.com.cadviewer.project.dto.ProjectStateRequest;
import tr.com.cadviewer.project.dto.ProjectSummaryResponse;
import tr.com.cadviewer.storage.CadFileStorage;

@RestController
@RequestMapping("/api/projects")
public class ProjectController {
    private final ProjectService projects;
    private final CadFileStorage files;

    public ProjectController(ProjectService projects, CadFileStorage files) {
        this.projects = projects;
        this.files = files;
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<ProjectOpenResponse> create(@RequestPart("file") MultipartFile file,
            @RequestPart("state") @Valid ProjectStateRequest state,
            @RequestParam(required = false) String projectName,
            HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(projects.create(projectName, file, state, ip(request)));
    }

    @PostMapping("/{id}/revisions")
    public ProjectSaveResponse save(@PathVariable UUID id,
            @Valid @RequestBody ProjectStateRequest state,
            HttpServletRequest request) {
        return projects.save(id, state, ip(request));
    }

    @GetMapping("/last-opened")
    public ProjectOpenResponse last() {
        return projects.last();
    }

    @GetMapping("/{id}")
    public ProjectOpenResponse open(@PathVariable UUID id) {
        return projects.open(id);
    }

    @GetMapping
    public PageResponse<ProjectSummaryResponse> list(@RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return projects.list(PageRequest.of(page, size, Sort.by(Sort.Direction.DESC, "lastOpenedAt")));
    }

    @GetMapping("/{id}/file")
    public ResponseEntity<StreamingResponseBody> file(@PathVariable UUID id, HttpServletRequest request) {
        var descriptor = projects.file(id);
        String etag = '"' + descriptor.sha256() + '"';
        if (etagMatches(request.getHeader(HttpHeaders.IF_NONE_MATCH), etag)) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED)
                    .eTag(descriptor.sha256())
                    .build();
        }

        StreamingResponseBody body = output -> files.stream(descriptor.blobId(), output);
        String disposition = ContentDisposition.attachment()
                .filename(descriptor.filename(), StandardCharsets.UTF_8)
                .build()
                .toString();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noCache().cachePrivate())
                .eTag(descriptor.sha256())
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition)
                .contentType(MediaType.parseMediaType(descriptor.contentType()))
                .contentLength(descriptor.size())
                .body(body);
    }

    static boolean etagMatches(String ifNoneMatch, String currentEtag) {
        if (ifNoneMatch == null || ifNoneMatch.isBlank()) {
            return false;
        }
        for (String candidate : ifNoneMatch.split(",")) {
            String value = candidate.trim();
            if (value.equals("*") || value.equals(currentEtag) || value.equals("W/" + currentEtag)) {
                return true;
            }
        }
        return false;
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable UUID id, HttpServletRequest request) {
        projects.delete(id, ip(request));
        return ResponseEntity.noContent().build();
    }

    private static String ip(HttpServletRequest request) {
        return request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
    }
}
