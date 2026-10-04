package tr.com.cadviewer.config;

import java.util.List;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.*;
import org.springframework.http.*;
import org.springframework.security.authentication.*;
import org.springframework.security.authentication.dao.DaoAuthenticationProvider;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.www.BasicAuthenticationFilter;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.web.cors.*;
import tr.com.cadviewer.jwt.JwtAuthoritiesConverter;
import tr.com.cadviewer.security.*;

@Configuration
@EnableMethodSecurity
public class SecurityConfiguration {
    /**
     * AccountStatusFilter yalnız Spring Security zincirinde, bearer token
     * çözüldükten sonra çalışmalıdır. Component olan servlet filtreleri Boot
     * tarafından ayrıca otomatik kaydedildiği için container kaydını kapatırız.
     */
    @Bean
    FilterRegistrationBean<AccountStatusFilter> accountStatusFilterRegistration(AccountStatusFilter filter) {
        FilterRegistrationBean<AccountStatusFilter> registration = new FilterRegistrationBean<>(filter);
        registration.setEnabled(false);
        return registration;
    }

    @Bean
    PasswordEncoder passwordEncoder() {
        return Argon2PasswordEncoder.defaultsForSpringSecurity_v5_8();
    }

    @Bean
    AuthenticationManager authenticationManager(DatabaseUserDetailsService uds, PasswordEncoder p) {
        DaoAuthenticationProvider provider = new DaoAuthenticationProvider(uds);
        provider.setPasswordEncoder(p);
        return new ProviderManager(provider);
    }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, SecurityProperties p, JwtAuthoritiesConverter converter,
            RestAuthenticationEntryPoint entry, RestAccessDeniedHandler denied, AccountStatusFilter accountStatus)
            throws Exception {
        CookieCsrfTokenRepository csrf = CookieCsrfTokenRepository.withHttpOnlyFalse();
        csrf.setCookieName("XSRF-TOKEN");
        csrf.setHeaderName("X-XSRF-TOKEN");
        csrf.setCookieCustomizer(c -> c.path("/").sameSite("Strict").secure(p.secureCookie()));
        http.cors(Customizer.withDefaults())
                .csrf(c -> c.csrfTokenRepository(csrf).csrfTokenRequestHandler(new SpaCsrfTokenRequestHandler()))
                .addFilterAfter(new CsrfCookieFilter(), BasicAuthenticationFilter.class)
                .addFilterAfter(accountStatus, BearerTokenAuthenticationFilter.class)
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(c -> c.disable()).formLogin(c -> c.disable()).httpBasic(
                        c -> c.disable())
                .logout(c -> c.disable())
                .authorizeHttpRequests(
                        a -> a.requestMatchers(HttpMethod.GET, "/api/auth/csrf", "/api/public/**").permitAll()
                                .requestMatchers(HttpMethod.POST, "/api/auth/login",
                                        "/api/auth/refresh", "/api/auth/logout")
                                .permitAll()
                                .requestMatchers(HttpMethod.GET, "/actuator/health", "/actuator/health/liveness",
                                        "/actuator/health/readiness")
                                .permitAll()
                                .requestMatchers("/actuator/**").hasRole("SUPERUSER")
                                // Eski sistem-kataloğu uçları geriye dönük olarak kaynakta kalsa da
                                // hiçbir rolden erişilemez. SuperUser CAD çalışma alanına döndüğünde
                                // yalnız ayrı sistem şirketinin verileri üzerinde çalışır; servis
                                // sorguları companyId ile tenant sınırını korur.
                                .requestMatchers("/api/admin/material-catalog/**").denyAll()
                                .requestMatchers("/api/projects/**", "/api/offers/**", "/api/material-catalog/**",
                                        "/api/sponsors/**")
                                .hasAnyRole("SUPERUSER", "COMPANY_ADMIN", "USER")
                                .anyRequest()
                                .authenticated())
                .oauth2ResourceServer(o -> o.jwt(j -> j.jwtAuthenticationConverter(converter))
                        .authenticationEntryPoint(entry).accessDeniedHandler(denied))
                .exceptionHandling(e -> e.authenticationEntryPoint(entry).accessDeniedHandler(denied))
                .headers(h -> h
                        .contentSecurityPolicy(c -> c.policyDirectives("default-src 'none'; frame-ancestors 'none'"))
                        .frameOptions(f -> f.deny()).contentTypeOptions(Customizer.withDefaults())
                        .httpStrictTransportSecurity(hsts -> hsts.includeSubDomains(true).preload(true)
                                .maxAgeInSeconds(31_536_000))
                        .permissionsPolicyHeader(policy -> policy.policy("camera=(), microphone=(), geolocation=()"))
                        .referrerPolicy(r -> r.policy(
                                org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER)));
        return http.build();
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(SecurityProperties p) {
        if (p.allowedOrigins() == null || p.allowedOrigins().isEmpty()
                || p.allowedOrigins().stream().anyMatch(origin -> origin == null || origin.isBlank()
                        || "*".equals(origin.trim()))) {
            throw new IllegalStateException("CORS_ALLOWED_ORIGINS açık ve tam origin değerleri içermelidir.");
        }
        CorsConfiguration c = new CorsConfiguration();
        c.setAllowedOrigins(p.allowedOrigins());
        c.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        c.setAllowedHeaders(List.of(HttpHeaders.AUTHORIZATION, HttpHeaders.CONTENT_TYPE, HttpHeaders.IF_NONE_MATCH,
                "X-XSRF-TOKEN", "X-Correlation-ID"));
        c.setExposedHeaders(List.of(HttpHeaders.ETAG, HttpHeaders.CONTENT_DISPOSITION, "X-Correlation-ID"));
        c.setAllowCredentials(true);
        c.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource s = new UrlBasedCorsConfigurationSource();
        s.registerCorsConfiguration("/api/**", c);
        return s;
    }
}
