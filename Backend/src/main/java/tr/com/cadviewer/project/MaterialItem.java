package tr.com.cadviewer.project;

import java.math.BigDecimal;
import jakarta.persistence.*;
import tr.com.cadviewer.common.model.AuditableEntity;

@Entity
@Table(name = "material_items")
public class MaterialItem extends AuditableEntity {
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "estimate_id", nullable = false)
    private MaterialEstimate estimate;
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

    protected MaterialItem() {
    }

    public MaterialItem(MaterialEstimate e, String id, int order, boolean selected, String description, String unit,
            BigDecimal q, String brand, BigDecimal material, BigDecimal labor) {
        estimate = e;
        clientId = id;
        itemOrder = order;
        this.selected = selected;
        this.description = description;
        this.unit = unit;
        quantity = q;
        this.brand = brand;
        materialUnitPrice = material;
        laborUnitPrice = labor;
    }

    public String getClientId() {
        return clientId;
    }

    public int getItemOrder() {
        return itemOrder;
    }

    public boolean isSelected() {
        return selected;
    }

    public String getDescription() {
        return description;
    }

    public String getUnit() {
        return unit;
    }

    public BigDecimal getQuantity() {
        return quantity;
    }

    public String getBrand() {
        return brand;
    }

    public BigDecimal getMaterialUnitPrice() {
        return materialUnitPrice;
    }

    public BigDecimal getLaborUnitPrice() {
        return laborUnitPrice;
    }
}
