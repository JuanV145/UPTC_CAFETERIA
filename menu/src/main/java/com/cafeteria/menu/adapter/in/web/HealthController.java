package com.cafeteria.menu.adapter.in.web;

import com.cafeteria.menu.generated.api.HealthApi;
import com.cafeteria.menu.generated.model.HealthStatus;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HealthController implements HealthApi {

    private final ReadinessProbe readinessProbe;
    private final Clock clock;

    public HealthController(ReadinessProbe readinessProbe, Clock clock) {
        this.readinessProbe = readinessProbe;
        this.clock = clock;
    }

    @Override
    public ResponseEntity<HealthStatus> getHealth() {
        if (!readinessProbe.isReady()) {
            throw new ServiceNotReadyException();
        }

        HealthStatus response = new HealthStatus(
                HealthStatus.StatusEnum.UP,
                HealthStatus.ServiceEnum.MENU_SERVICE,
                OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC));
        return ResponseEntity.ok(response);
    }
}
