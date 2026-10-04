package tr.com.cadviewer.sponsor;

import java.time.Duration;
import java.util.*;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/sponsors")
public class SponsorController {
    private final SponsorService service;

    public SponsorController(SponsorService service) { this.service = service; }

    @GetMapping
    public List<SponsorView> list() { return service.list(); }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<SponsorView> upload(@RequestParam(required = false) String displayName,
            @RequestPart("file") MultipartFile file, HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(service.upload(displayName, file, request.getRemoteAddr()));
    }

    @GetMapping("/{id}/image")
    public ResponseEntity<byte[]> image(@PathVariable UUID id) {
        var file = service.image(id);
        return ResponseEntity.ok().contentType(MediaType.IMAGE_PNG).cacheControl(CacheControl.maxAge(Duration.ofHours(1)).cachePrivate())
                .eTag("\"sponsor-" + file.version() + "\"").body(file.bytes());
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> remove(@PathVariable UUID id, HttpServletRequest request) {
        service.remove(id, request.getRemoteAddr());
        return ResponseEntity.noContent().build();
    }
}
