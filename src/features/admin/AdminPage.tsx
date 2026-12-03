import { RightOutlined } from "@ant-design/icons";
import { useGetIdentity } from "@refinedev/core";
import { Button } from "antd";
import { Link } from "react-router-dom";
import { featureCatalog } from "../../config/featureCatalog";
import PageLayout from "../../shared/components/PageLayout";
import { useConfirmLogout } from "../../shared/hooks/useConfirmLogout";

export default function Admin() {
  const { data: me } = useGetIdentity();
  const logout = useConfirmLogout();

  return (
    <PageLayout
      title="Admin panel"
      actions={
        <>
          {me?.email ? <span className="app-page__user">{me.email}</span> : null}
          <Button onClick={logout}>Logout</Button>
        </>
      }
    >
      <nav className="admin-tools" aria-label="Workspace tools">
        {featureCatalog.filter((feature) => feature.id !== "dashboard").map((feature) => (
          <Link key={feature.id} to={feature.path} aria-label={feature.label}>
            {feature.icon}
            {feature.label}
            <RightOutlined aria-hidden />
          </Link>
        ))}
      </nav>
    </PageLayout>
  );
}
