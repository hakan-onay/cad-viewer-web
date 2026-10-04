package tr.com.cadviewer.security;

import java.time.Duration;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import tr.com.cadviewer.common.exception.ForbiddenOperationException;
import tr.com.cadviewer.config.SecurityProperties;

@Service
public class TurnstileValidator {
    private static final String VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

    private final SecurityProperties properties;
    private final RestClient client;

    public TurnstileValidator(SecurityProperties properties) {
        this.properties = properties;
        SimpleClientHttpRequestFactory requests = new SimpleClientHttpRequestFactory();
        requests.setConnectTimeout(Duration.ofSeconds(3));
        requests.setReadTimeout(Duration.ofSeconds(5));
        this.client = RestClient.builder().requestFactory(requests).build();
    }

    public void validate(String token, String ip) {
        if (!properties.turnstileEnabled())
            return;
        if (token == null || token.isBlank() || token.length() > 2048) {
            throw new ForbiddenOperationException("Bot doğrulaması eksik.");
        }

        var form = new LinkedMultiValueMap<String, String>();
        form.add("secret", properties.turnstileSecret());
        form.add("response", token);
        if (ip != null && !ip.isBlank() && !"unknown".equals(ip))
            form.add("remoteip", ip);

        try {
            Map<?, ?> response = client.post()
                    .uri(VERIFY_URL)
                    .contentType(MediaType.APPLICATION_FORM_URLENCODED)
                    .body(form)
                    .retrieve()
                    .body(Map.class);
            if (response == null || !Boolean.TRUE.equals(response.get("success"))) {
                throw new ForbiddenOperationException("Bot doğrulaması başarısız.");
            }
        } catch (ForbiddenOperationException error) {
            throw error;
        } catch (RuntimeException error) {
            throw new ForbiddenOperationException("Bot doğrulama servisine ulaşılamadı.");
        }
    }
}
