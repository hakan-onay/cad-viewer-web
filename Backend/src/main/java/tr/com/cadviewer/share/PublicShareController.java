package tr.com.cadviewer.share;

import java.nio.charset.StandardCharsets;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;
import tr.com.cadviewer.share.dto.PublicProjectOpenResponse;
import tr.com.cadviewer.storage.CadFileStorage;

@RestController
@RequestMapping("/api/public/shares")
public class PublicShareController {
    private final ProjectShareService shares;
    private final CadFileStorage files;

    public PublicShareController(ProjectShareService shares, CadFileStorage files) {
        this.shares = shares;
        this.files = files;
    }

    @GetMapping("/{token}")
    public PublicProjectOpenResponse open(@PathVariable String token) {
        return shares.open(token);
    }

    @GetMapping("/{token}/file")
    public ResponseEntity<StreamingResponseBody> file(@PathVariable String token) {
        var descriptor = shares.file(token);
        StreamingResponseBody body = output -> files.stream(descriptor.blobId(), output);
        String disposition = ContentDisposition.inline()
                .filename(descriptor.filename(), StandardCharsets.UTF_8).build().toString();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noCache().cachePrivate())
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition)
                .contentType(MediaType.parseMediaType(descriptor.contentType()))
                .contentLength(descriptor.size())
                .body(body);
    }
}
