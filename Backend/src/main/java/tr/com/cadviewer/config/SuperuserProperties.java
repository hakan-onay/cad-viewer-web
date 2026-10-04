package tr.com.cadviewer.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.superuser")
public record SuperuserProperties(String username, String password, String fullName) {
}
