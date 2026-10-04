package tr.com.cadviewer.offer;

import java.math.BigDecimal;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import tr.com.cadviewer.common.model.AuditableEntity;
import tr.com.cadviewer.project.dto.MaterialItemDto;

@Entity
@Table(name = "offer_items")
public class OfferItem extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "offer_id", nullable = false)
    private Offer offer;

    @Column(name = "client_id", nullable = false, length = 100)
    private String clientId;

    @Column(name = "item_order", nullable = false)
    private int itemOrder;

    @Column(nullable = false)
    private boolean selected;

    @Column(nullable = false, length = 500)
    private String description;

    @Column(nullable = false, length = 30)
    private String unit;

    @Column(nullable = false, precision = 18, scale = 4)
    private BigDecimal quantity;

    @Column(nullable = false, length = 160)
    private String brand;

    @Column(name = "material_unit_price", nullable = false, precision = 18, scale = 4)
    private BigDecimal materialUnitPrice;

    @Column(name = "labor_unit_price", nullable = false, precision = 18, scale = 4)
    private BigDecimal laborUnitPrice;

    protected OfferItem() { }

    public OfferItem(Offer offer, MaterialItemDto item, int order) {
        this.offer = offer;
        this.clientId = item.id();
        this.itemOrder = order;
        this.selected = item.selected();
        this.description = item.description() == null ? "" : item.description().trim();
        this.unit = item.unit().trim();
        this.quantity = nonNull(item.quantity());
        this.brand = item.brand() == null ? "" : item.brand().trim();
        this.materialUnitPrice = nonNull(item.materialUnitPrice());
        this.laborUnitPrice = nonNull(item.laborUnitPrice());
    }

    public String getClientId() { return clientId; }
    public int getItemOrder() { return itemOrder; }
    public boolean isSelected() { return selected; }
    public String getDescription() { return description; }
    public String getUnit() { return unit; }
    public BigDecimal getQuantity() { return quantity; }
    public String getBrand() { return brand; }
    public BigDecimal getMaterialUnitPrice() { return materialUnitPrice; }
    public BigDecimal getLaborUnitPrice() { return laborUnitPrice; }

    private static BigDecimal nonNull(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
