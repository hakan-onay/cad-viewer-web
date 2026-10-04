package tr.com.cadviewer.common.advice;

import java.net.URI;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import org.slf4j.MDC;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.*;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.*;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import tr.com.cadviewer.common.exception.*;

@RestControllerAdvice
public class GlobalExceptionHandler {
    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);
    @ExceptionHandler(ResourceNotFoundException.class)
    ProblemDetail notFound(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.NOT_FOUND, "Kayıt bulunamadı", e.getMessage(), r);
    }

    @ExceptionHandler(ConflictException.class)
    ProblemDetail conflict(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.CONFLICT, "İşlem çakışması", e.getMessage(), r);
    }

    @ExceptionHandler({ ForbiddenOperationException.class, AccessDeniedException.class })
    ProblemDetail forbidden(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.FORBIDDEN, "Erişim reddedildi", e.getMessage(), r);
    }

    @ExceptionHandler({ BadCredentialsException.class, AuthenticationCredentialsNotFoundException.class,
            CredentialsExpiredException.class })
    ProblemDetail unauthorized(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.UNAUTHORIZED, "Oturum açılamadı", e.getMessage(), r);
    }

    @ExceptionHandler(LockedException.class)
    ProblemDetail locked(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.LOCKED, "Hesap geçici olarak kilitli", e.getMessage(), r);
    }

    @ExceptionHandler(RateLimitExceededException.class)
    ProblemDetail rate(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.TOO_MANY_REQUESTS, "Çok fazla istek", e.getMessage(), r);
    }

    @ExceptionHandler(InvalidFileException.class)
    ProblemDetail file(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.BAD_REQUEST, "Dosya kabul edilmedi", e.getMessage(), r);
    }

    @ExceptionHandler(StorageUnavailableException.class)
    ProblemDetail storage(RuntimeException e, HttpServletRequest r) {
        log.error("Dosya deposu işlemi başarısız. correlationId={}, path={}", MDC.get("correlationId"),
                r.getRequestURI(), e);
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "Dosya deposuna ulaşılamıyor",
                "Dosya işlemi şu anda tamamlanamadı. Lütfen tekrar deneyin.", r);
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    ProblemDetail large(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.PAYLOAD_TOO_LARGE, "Dosya çok büyük", "CAD dosyası izin verilen boyutu aşıyor.", r);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ProblemDetail validation(MethodArgumentNotValidException e, HttpServletRequest r) {
        ProblemDetail p = problem(HttpStatus.BAD_REQUEST, "Doğrulama hatası",
                "Gönderilen alanlardan biri veya birkaçı geçersiz.", r);
        Map<String, String> errors = new LinkedHashMap<>();
        e.getBindingResult().getFieldErrors().forEach(x -> errors.putIfAbsent(x.getField(), x.getDefaultMessage()));
        p.setProperty("errors", errors);
        return p;
    }

    @ExceptionHandler(ConstraintViolationException.class)
    ProblemDetail constraint(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.BAD_REQUEST, "Doğrulama hatası", e.getMessage(), r);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ProblemDetail illegalArgument(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.BAD_REQUEST, "Geçersiz istek", e.getMessage(), r);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    ProblemDetail integrity(RuntimeException e, HttpServletRequest r) {
        return problem(HttpStatus.CONFLICT, "Veri çakışması", "Aynı bilgiyle kayıtlı başka bir veri bulunuyor.", r);
    }

    @ExceptionHandler(Exception.class)
    ProblemDetail unexpected(Exception e, HttpServletRequest r) {
        log.error("Beklenmeyen API hatası. correlationId={}, path={}", MDC.get("correlationId"),
                r.getRequestURI(), e);
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "Sunucu hatası",
                "İşlem tamamlanamadı. Hata koduyla sistem yöneticisine başvurun.", r);
    }

    private ProblemDetail problem(HttpStatus status, String title, String detail, HttpServletRequest request) {
        ProblemDetail p = ProblemDetail.forStatusAndDetail(status, detail);
        p.setTitle(title);
        p.setType(URI.create("https://cadviewer.local/problems/" + status.value()));
        p.setInstance(URI.create(request.getRequestURI()));
        p.setProperty("timestamp", Instant.now());
        p.setProperty("correlationId", MDC.get("correlationId"));
        return p;
    }
}
