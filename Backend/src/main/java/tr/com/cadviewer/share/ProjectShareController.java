package tr.com.cadviewer.share;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import tr.com.cadviewer.share.dto.*;

@RestController
@RequestMapping("/api/projects/{projectId}/share")
public class ProjectShareController {
    private final ProjectShareService shares;

    public ProjectShareController(ProjectShareService shares) {
        this.shares = shares;
    }

    @PostMapping
    public ResponseEntity<ProjectShareResponse> create(@PathVariable UUID projectId,
            @Valid @RequestBody CreateShareRequest body, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(shares.create(projectId, body, ip(request)));
    }

    @GetMapping
    public List<ProjectShareListItemResponse> list(@PathVariable UUID projectId) {
        return shares.list(projectId);
    }

    @DeleteMapping
    public ResponseEntity<Void> revokeAll(@PathVariable UUID projectId, HttpServletRequest request) {
        shares.revokeAll(projectId, ip(request));
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{shareId}")
    public ResponseEntity<Void> revokeOne(@PathVariable UUID projectId, @PathVariable UUID shareId,
            HttpServletRequest request) {
        shares.revokeOne(projectId, shareId, ip(request));
        return ResponseEntity.noContent().build();
    }

    private static String ip(HttpServletRequest request) {
        return request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
    }
}
