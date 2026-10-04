package tr.com.cadviewer.offer;

import java.util.List;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import tr.com.cadviewer.offer.dto.OfferRequest;
import tr.com.cadviewer.offer.dto.OfferResponse;
import tr.com.cadviewer.offer.dto.OfferSummaryResponse;

@RestController
@RequestMapping("/api/offers")
public class OfferController {

    private final OfferService service;

    public OfferController(OfferService service) {
        this.service = service;
    }

    @GetMapping
    public List<OfferSummaryResponse> list() {
        return service.list();
    }

    @GetMapping("/{id}")
    public OfferResponse get(@PathVariable UUID id) {
        return service.get(id);
    }

    @PostMapping
    public ResponseEntity<OfferResponse> create(
            @Valid @RequestBody OfferRequest request,
            HttpServletRequest servlet
    ) {
        return ResponseEntity
                .status(HttpStatus.CREATED)
                .body(
                        service.create(
                                request,
                                servlet.getRemoteAddr()
                        )
                );
    }

    @PutMapping("/{id}")
    public OfferResponse update(
            @PathVariable UUID id,
            @Valid @RequestBody OfferRequest request,
            HttpServletRequest servlet
    ) {
        return service.update(
                id,
                request,
                servlet.getRemoteAddr()
        );
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(
            @PathVariable UUID id,
            HttpServletRequest servlet
    ) {
        service.delete(
                id,
                servlet.getRemoteAddr()
        );

        return ResponseEntity.noContent().build();
    }
}
